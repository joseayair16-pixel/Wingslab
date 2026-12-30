'use client';

import { startTransition, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

import { io } from 'socket.io-client';
import { MapPin, Plus, Search, Star, Trash2, LogOut, X, Loader2, Pencil, Camera, Smartphone, PackageCheck, ReceiptText, QrCode, Gift, Award, UserRound, Check, Store } from 'lucide-react';
import { getWingslabApiUrl, getWingslabSocketUrl, getOrderStatusLabel, readStoredSession, persistStoredSession, requestJson, clearStoredSession, logoutStoredSession, forceSessionExpired, setGlobalSessionExpiredHandler, flushPendingDeviceUnpair, type AuthUser } from '@sadel/shared';
import { installSocketRecovery } from '../../../../shared/src/socket-recovery';
import { markSessionClosedNotice } from '../../components/SessionClosedModal';
import { OrdersView } from '../../views/OrdersView';
import { CustomerNavigation } from '../../components/CustomerNavigation';
import { CustomerSupport } from '../../components/CustomerSupport';
import { PageHeader } from '../../components/PageHeader';
import { createPlacesSource, fetchSelectedPlaceFields, type PlacesSuggestion } from '../../lib/places';
import { ensureGoogleMapsScript } from '../../lib/googleMaps';
import { usePushNotifications } from '../../hooks/usePushNotifications';
import { PushActivationButton } from '../../components/PushActivationButton';
import { revokeCustomerPush } from '../../lib/revokeCustomerPush';
import officialLogo from '../../assets/wingslab-wordmark.png';
import { LoyaltyCard } from '../../../../shared/src/loyalty-card';

const AuthModal = dynamic(() => import('../../components/AuthModal').then(module => module.AuthModal), { ssr: false });
const LoyaltyQrPanel = dynamic(() => import('../../components/LoyaltyQrPanel').then(module => module.LoyaltyQrPanel), {
  ssr: false,
  loading: () => <p role="status" className="wl-fidelity-message">Cargando tu QR…</p>,
});

const storageKey = 'sadel.customer';
const ACCOUNT_SECTION_CACHE_MS = 30_000;

type AccountSection = 'pedidos' | 'fidelidad' | 'perfil' | 'soporte';

function accountSectionFromHash(): AccountSection {
  if (typeof window === 'undefined') return 'perfil';
  const hash = window.location.hash.slice(1);
  return hash === 'pedidos' || hash === 'fidelidad' || hash === 'soporte' ? hash : 'perfil';
}
const ORDERS_PAGE_SIZE = 15;

function OrderNotificationSettings({ token }: { token: string }) {
  const { isSubscribed, subscribe, needsIosInstall, pushSupportIssue, permissionDenied } = usePushNotifications();

  return <section className="wl-profile-card p-4" aria-label="Notificaciones">
    <h2 className="font-bold">Notificaciones</h2>
    <p className="mt-1 text-sm" role="status">{isSubscribed ? 'Activadas en este dispositivo. Recibirás avisos de tus pedidos, ofertas y promociones.' : permissionDenied ? 'Permiso bloqueado. Actívalo en Ajustes → Notificaciones para recibir los avisos.' : needsIosInstall ? 'Añade WingsLab a la pantalla de inicio y ábrelo desde allí para activar los avisos.' : pushSupportIssue || 'Recibe avisos de tus pedidos, ofertas y promociones aunque no tengas WingsLab abierto.'}</p>
    {!isSubscribed && !needsIosInstall && !pushSupportIssue && !permissionDenied && <PushActivationButton activate={() => subscribe(token)} className="wl-profile-add mt-2 min-h-11" />}
  </section>;
}
const moneyFormatter = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const money = (amount: number) => moneyFormatter.format(amount);
const orderDateFormatter = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
function formatOrderDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? orderDateFormatter.format(date) : 'Fecha no disponible';
}

type LoyaltyHistoryItem = {
  sequence: number; goal: number; stamps: number; rewardDescription: string;
  rewardKind: string; rewardValue: number | null; completedAt: string | null;
  redeemed: boolean; reserved: boolean;
};

const emptyAddressForm = {
  street: '', number: '', apartment: '', neighborhood: '', city: '',
  state: '', zipCode: '', country: 'MX', reference: '', latitude: '', longitude: '',
};

function profileInitials(name: string, phone: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (phone || '?').replace(/\D/g, '').slice(-2) || '?';
}

function memberSinceLabel(createdAt?: string): string {
  if (!createdAt) return 'Miembro de WingsLab';
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return 'Miembro de WingsLab';
  return `Miembro desde ${new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' }).format(date)}`;
}

function ensureEditFieldVisible(input: HTMLInputElement) {
  const scroll = input.closest<HTMLElement>('.wl-edit-profile-scroll');
  if (!scroll) return;
  const inputRect = input.getBoundingClientRect();
  const scrollRect = scroll.getBoundingClientRect();
  if (inputRect.bottom > scrollRect.bottom - 16) {
    scroll.scrollBy({ top: inputRect.bottom - scrollRect.bottom + 20, behavior: 'smooth' });
  } else if (inputRect.top < scrollRect.top + 16) {
    scroll.scrollBy({ top: inputRect.top - scrollRect.top - 20, behavior: 'smooth' });
  }
}

function fullName(user: AuthUser | null): string {
  return [user?.name, user?.lastName].filter(Boolean).join(' ').trim() || 'Tu cuenta WingsLab';
}

function addressLabel(address: any): string {
  return [address.street, address.number].filter(Boolean).join(' ');
}

function addressDetail(address: any): string {
  return [address.neighborhood, address.city, address.state, address.zipCode].filter(Boolean).join(', ');
}

function RewardImage({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (!src || failed) return <span className="wl-reward-feature-icon"><Gift aria-hidden="true" /></span>;
  return <span className="wl-reward-feature-image-wrap" aria-hidden="true">
    {!loaded && <Gift className="wl-reward-feature-placeholder" />}
    <img src={src} alt="" className={`wl-reward-feature-image ${loaded ? 'is-loaded' : ''}`} decoding="async" fetchPriority="high" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
  </span>;
}

function AddressPinMap({ latitude, longitude, onChange }: { latitude: number; longitude: number; onChange: (latitude: number, longitude: number) => void }) {
  const elementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  const positionRef = useRef({ lat: latitude, lng: longitude });
  const [unavailable, setUnavailable] = useState(false);
  onChangeRef.current = onChange;
  positionRef.current = { lat: latitude, lng: longitude };

  useEffect(() => {
    let active = true;
    let listeners: any[] = [];
    void ensureGoogleMapsScript().then(google => {
      if (!active) return;
      if (!google?.maps || !elementRef.current) { setUnavailable(true); return; }
      const map = new google.maps.Map(elementRef.current, { center: positionRef.current, zoom: 17, streetViewControl: false, mapTypeControl: false, fullscreenControl: false });
      const marker = new google.maps.Marker({ map, position: positionRef.current, draggable: true, title: 'Ubicación de entrega' });
      mapRef.current = map;
      markerRef.current = marker;
      const update = (position: any) => {
        if (position) onChangeRef.current(position.lat(), position.lng());
      };
      listeners = [map.addListener('click', (event: any) => update(event.latLng)), marker.addListener('dragend', (event: any) => update(event.latLng))];
    }).catch(() => { if (active) setUnavailable(true); });
    return () => {
      active = false;
      listeners.forEach(listener => listener.remove());
      markerRef.current?.setMap(null);
      markerRef.current = null;
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const position = { lat: latitude, lng: longitude };
    markerRef.current?.setPosition(position);
    mapRef.current?.panTo(position);
  }, [latitude, longitude]);

  return <div className="wl-addr-map-section">
    <span className="wl-addr-map-label">Ubicación de entrega</span>
    <div ref={elementRef} role="region" aria-label="Mapa para fijar la ubicación de entrega" className="wl-addr-map" />
    <p className="wl-addr-map-hint">{unavailable ? 'No se pudo cargar el mapa. Intenta de nuevo.' : 'Arrastra el pin o toca el mapa para ajustar la ubicación exacta.'}</p>
  </div>;
}

export default function CustomerAccount() {
  const router = useRouter();
  const [token, setToken] = useState('');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [orders, setOrders] = useState<any[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersLoadFailed, setOrdersLoadFailed] = useState(false);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersPageLoading, setOrdersPageLoading] = useState(false);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersSummary, setOrdersSummary] = useState({ active: 0, completed: 0 });
  const [addresses, setAddresses] = useState<any[]>([]);
  const [loyalty, setLoyalty] = useState<any>(null);
  const [selectedStamp, setSelectedStamp] = useState<{ index: number; detail: any } | null>(null);
  useEffect(() => {
    if (!selectedStamp) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedStamp(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [selectedStamp]);
  const [customerStats, setCustomerStats] = useState<{ totalOrders: number } | null>(null);
  const [showLoyaltyQr, setShowLoyaltyQr] = useState(false);
  const qrDialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (showLoyaltyQr && !qrDialogRef.current?.open) qrDialogRef.current?.showModal();
  }, [showLoyaltyQr]);
  const [loyaltyRevision, setLoyaltyRevision] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<{ name: string; lastName: string; photoSource: string | null }>({ name: '', lastName: '', photoSource: null });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [editViewport, setEditViewport] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    if (!editOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !editSaving) setEditOpen(false); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [editOpen, editSaving]);
  useEffect(() => {
    if (!editOpen || !window.visualViewport) { setEditViewport(null); return; }
    const viewport = window.visualViewport;
    const sync = () => {
      setEditViewport({ top: viewport.offsetTop, height: viewport.height });
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && active.closest('.wl-edit-profile-scroll')) {
        window.setTimeout(() => ensureEditFieldVisible(active), 120);
      }
    };
    sync();
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      viewport.removeEventListener('resize', sync);
      viewport.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      setEditViewport(null);
    };
  }, [editOpen]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailError, setDetailError] = useState(false);
  useEffect(() => {
    if (!detailOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setDetailOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [detailOpen]);
  const [section, setSection] = useState<AccountSection>(accountSectionFromHash);
  const sectionFetchMetaRef = useRef({ token: '', profile: 0, addresses: 0, loyalty: 0, loyaltyRevision: -1 });
  const loadOrdersRef = useRef<() => void>(() => {});
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [addressQuery, setAddressQuery] = useState('');
  const [addressSuggestions, setAddressSuggestions] = useState<PlacesSuggestion[]>([]);
  const [addressBusy, setAddressBusy] = useState(false);
  const [addressSelecting, setAddressSelecting] = useState(false);
  const [pinStatus, setPinStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [addressViewport, setAddressViewport] = useState<{ top: number; height: number } | null>(null);
  const [addressForm, setAddressForm] = useState({ ...emptyAddressForm });
  const [savingAddress, setSavingAddress] = useState(false);
  const [deletingAddressId, setDeletingAddressId] = useState<string | null>(null);
  const [addressToDelete, setAddressToDelete] = useState<{ id: string; label: string } | null>(null);
  const [deleteAddressError, setDeleteAddressError] = useState('');
  const [addressError, setAddressError] = useState('');
  const [loyaltyError, setLoyaltyError] = useState(false);
  const apiBase = getWingslabApiUrl();
  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash.slice(1);
      const next: AccountSection = hash === 'pedidos' || hash === 'fidelidad' || hash === 'soporte' ? hash : 'perfil';
      startTransition(() => setSection(next));
      window.scrollTo(0, 0);
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    const saved = readStoredSession(storageKey);
    if (saved?.token) { setToken(saved.token); setUser(saved.user); }
    setSessionReady(true);
    // Si el logout ocurrió sin red, terminar la desvinculación al reconectar.
    void flushPendingDeviceUnpair(apiBase).catch(() => {});
    const onOnline = () => { void flushPendingDeviceUnpair(apiBase).catch(() => {}); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [apiBase]);
  useEffect(() => {
    if (!sessionReady || token) return;
    router.replace('/');
  }, [sessionReady, token, router]);
  // Un refresh silencioso de requestJson renueva el token en localStorage pero
  // no el estado React. Sin esto, las llamadas y el socket de esta vista siguen
  // usando el token viejo hasta recargar la página.
  useEffect(() => {
    const onTokenRefreshed = (event: Event) => {
      const nextToken = (event as CustomEvent<string>).detail;
      if (nextToken) {
        const saved = readStoredSession(storageKey);
        setUser(saved.user);
        setToken(nextToken);
      }
    };
    window.addEventListener('sadel:token-refreshed', onTokenRefreshed);
    return () => window.removeEventListener('sadel:token-refreshed', onTokenRefreshed);
  }, []);
  // Mismo cierre de sesión global que el storefront: un 401 irrecuperable o un
  // socket rechazado deben limpiar esta vista, no dejarla con datos obsoletos.
  useEffect(() => {
    setGlobalSessionExpiredHandler(() => {
      // Un 401 irrecuperable también debe desvincular el dispositivo: si no,
      // seguirá recibiendo avisos del usuario anterior.
      void revokeCustomerPush().catch(() => {});
      clearStoredSession(storageKey);
      setToken(''); setUser(null); setOrders([]); setAddresses([]);
      window.dispatchEvent(new Event('sadel:session-changed'));
      setLoyalty(null); setAuthOpen(true);
    });
    return () => setGlobalSessionExpiredHandler(null);
  }, []);
  // El perfil completo (apellido, foto y fecha real) vive en /customer/profile;
  // el login solo entrega un subconjunto. Una sola fuente de verdad: `user`.
  useEffect(() => {
    if (!token || section !== 'perfil') return;
    const meta = sectionFetchMetaRef.current;
    if (meta.token !== token) {
      meta.token = token;
      meta.profile = 0;
      meta.addresses = 0;
      meta.loyalty = 0;
      meta.loyaltyRevision = -1;
    }
    if (meta.profile && Date.now() - meta.profile < ACCOUNT_SECTION_CACHE_MS) return;
    let active = true;
    void requestJson<any>({ apiBase, path: '/customer/profile', token })
      .then(result => {
        if (!active) return;
        const profileUser = result.data?.user;
        if (profileUser) {
          setUser(current => current ? {
            ...current,
            name: profileUser.name ?? current.name,
            lastName: profileUser.lastName ?? current.lastName,
            phone: profileUser.phone ?? current.phone,
            profilePhoto: profileUser.profilePhoto ?? null,
            createdAt: profileUser.createdAt ?? current.createdAt,
          } : current);
        }
        setCustomerStats({ totalOrders: Number(result.data?.totalOrders) || 0 });
        meta.profile = Date.now();
      })
      .catch(() => {});
    return () => { active = false; };
  }, [apiBase, token, section]);
  useEffect(() => {
    if (!token || section !== 'perfil') return;
    const meta = sectionFetchMetaRef.current;
    if (meta.token !== token) {
      meta.token = token;
      meta.profile = 0;
      meta.addresses = 0;
      meta.loyalty = 0;
      meta.loyaltyRevision = -1;
    }
    if (meta.addresses && Date.now() - meta.addresses < ACCOUNT_SECTION_CACHE_MS) return;
    let active = true;
    void requestJson<any>({ apiBase, path: '/customer/addresses', token })
      .then(result => { if (active) { setAddresses(result.data); meta.addresses = Date.now(); } })
      .catch(() => { if (active) setError('No se pudieron consultar tus direcciones.'); });
    return () => { active = false; };
  }, [apiBase, token, section]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    let ordersInFlight = false;
    let ordersRefreshPending = false;
    const load = async () => {
      if (!active) return;
      // No descartar indefinidamente una respuesta lenta por nuevas consultas.
      if (ordersInFlight) { ordersRefreshPending = true; return; }
      ordersInFlight = true;
      try {
        const result = await requestJson<any>({ apiBase, path: `/me/pedidos?page=${ordersPage}&limit=${ORDERS_PAGE_SIZE}`, token });
        if (active) {
          const data = result.data || {};
          const items = Array.isArray(data.items) ? data.items : [];
          const total = typeof data.total === 'number' ? data.total : items.length;
          if (ordersPage > 1 && items.length === 0 && total > 0) {
            setOrdersPage(Math.max(1, Math.ceil(total / ORDERS_PAGE_SIZE)));
            return;
          }
          setOrders(items);
          setOrdersTotal(total);
          setOrdersSummary(data.summary && typeof data.summary.active === 'number' && typeof data.summary.completed === 'number'
            ? { active: data.summary.active, completed: data.summary.completed }
            : {
                active: items.filter((order: any) => ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'IN_TRANSIT'].includes(order.status)).length,
                completed: items.filter((order: any) => ['DELIVERED', 'COMPLETED', 'PICKED_UP'].includes(order.status)).length,
              });
          setOrdersLoadFailed(false);
        }
      } catch { if (active) setOrdersLoadFailed(true); }
      finally {
        ordersInFlight = false;
        if (active) {
          setOrdersLoading(false);
          setOrdersPageLoading(false);
          if (ordersRefreshPending) { ordersRefreshPending = false; void load(); }
        }
      }
    };
    loadOrdersRef.current = load;
    void load();
    return () => {
      active = false;
      if (loadOrdersRef.current === load) loadOrdersRef.current = () => {};
    };
  }, [apiBase, token, ordersPage]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    // Leer el token de localStorage en cada intento evita reconectar con el
    // access token viejo después de una rotación.
    const getSocketToken = () => readStoredSession(storageKey).token || token;
    const socket = io(getWingslabSocketUrl(), {
      auth: { token: getSocketToken() },
      // Polling inicial con upgrade a WebSocket si la red lo permite.
      transports: ['polling', 'websocket'],
      reconnection: true,
    });
    const handleReconnectAttempt = () => { socket.auth = { token: getSocketToken() }; };
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    const stopRecovery = installSocketRecovery({ apiBase, storageKey, socket, isActive: () => active, onLoggedOut: () => forceSessionExpired() });
    const refreshVisible = () => { if (document.visibilityState === 'visible') void loadOrdersRef.current(); };
    let connectedBefore = false;
    socket.on('connect', () => {
      socket.emit('join-room');
      if (connectedBefore) refreshVisible();
      connectedBefore = true;
    });
    for (const event of ['order:accepted', 'order:preparing', 'order:ready', 'order:in-transit', 'order:driver-arrived', 'order:delivered', 'order:rejected', 'order:cancelled']) socket.on(event, refreshVisible);
    const timer = window.setInterval(refreshVisible, 30000);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('online', refreshVisible);
    return () => {
      active = false;
      stopRecovery();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('online', refreshVisible);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.disconnect();
    };
  }, [apiBase, token]);
  useEffect(() => {
    if (!token) { setLoyalty(null); setLoyaltyError(false); return; }
    if (section !== 'fidelidad') return;
    const meta = sectionFetchMetaRef.current;
    if (meta.token !== token) {
      meta.token = token;
      meta.profile = 0;
      meta.addresses = 0;
      meta.loyalty = 0;
      meta.loyaltyRevision = -1;
    }
    if (meta.loyaltyRevision !== loyaltyRevision) {
      meta.loyalty = 0;
      meta.loyaltyRevision = loyaltyRevision;
    }
    if (meta.loyalty && Date.now() - meta.loyalty < ACCOUNT_SECTION_CACHE_MS) return;
    let active = true;
    void requestJson<any>({ apiBase, path: '/customer/lealtad', token }).then(result => {
      if (!active) return;
      if (result.data?.rewardKind === 'PRODUCT' && result.data.rewardProductImage) {
        // Adelantar la descarga aunque el usuario todavía no abra Fidelidad.
        const image = new Image();
        image.src = result.data.rewardProductImage;
      }
      setLoyalty(result.data);
      setLoyaltyError(false);
      meta.loyalty = Date.now();
    }).catch(() => { if (active) setLoyaltyError(true); });
    return () => { active = false; };
  }, [apiBase, token, section, loyaltyRevision]);
  const selectedOrderStatus = orders.find(order => order.id === selected)?.status;
  useEffect(() => {
    if (!detailOpen || !selected || !token) return;
    let active = true;
    setDetail(null);
    setDetailError(false);
    void requestJson<any>({ apiBase, path: `/me/pedidos/${selected}`, token }).then(r => { if (active) setDetail(r.data); }).catch(() => { if (active) setDetailError(true); });
    return () => { active = false; };
  }, [apiBase, token, selected, detailOpen, selectedOrderStatus]);

  const placesSourceRef = useRef<ReturnType<typeof createPlacesSource> | null>(null);
  const addressSelectionRef = useRef(0);
  const pinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const numberEditedRef = useRef(false);
  useEffect(() => () => { placesSourceRef.current?.cancel(); if (pinTimerRef.current) clearTimeout(pinTimerRef.current); addressSelectionRef.current += 1; }, []);
  useEffect(() => {
    if (!addressModalOpen || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const update = () => setAddressViewport({ top: viewport.offsetTop, height: viewport.height });
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update); };
  }, [addressModalOpen]);

  const cancelPinLookup = () => {
    if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
    pinTimerRef.current = null;
    setPinStatus('idle');
  };

  const searchAddresses = (query: string) => {
    addressSelectionRef.current += 1;
    cancelPinLookup();
    numberEditedRef.current = false;
    setAddressSelecting(false);
    setAddressQuery(query);
    setAddressForm(current => ({ ...emptyAddressForm, reference: current.reference }));
    setAddressSuggestions([]);
    setAddressError('');
    if (!placesSourceRef.current) placesSourceRef.current = createPlacesSource();
    placesSourceRef.current.search(query, {
      onResults: setAddressSuggestions,
      onBusy: setAddressBusy,
    });
  };

  const selectAddressSuggestion = async (suggestion: PlacesSuggestion) => {
    const selection = ++addressSelectionRef.current;
    cancelPinLookup();
    numberEditedRef.current = false;
    placesSourceRef.current?.cancel();
    setAddressBusy(false);
    setAddressSelecting(true);
    setAddressSuggestions([]);
    try {
      const place = await fetchSelectedPlaceFields(suggestion, ['addressComponents', 'location', 'formattedAddress']);
      if (selection !== addressSelectionRef.current) return;
      if (!place.location) throw new Error('Place has no location');
      const component = (types: string[]) => place.addressComponents?.find((c: any) => c.types?.some((t: string) => types.includes(t)))?.longText || '';
      setAddressForm((current) => ({
        ...current,
        street: component(['route']) || place.formattedAddress || suggestion.name || '',
        number: component(['street_number']),
        neighborhood: component(['sublocality', 'neighborhood']),
        city: component(['locality']),
        state: component(['administrative_area_level_1']),
        zipCode: component(['postal_code']),
        country: component(['country']) || 'México',
        latitude: String(place.location.lat()),
        longitude: String(place.location.lng()),
      }));
      setAddressQuery(place.formattedAddress || suggestion.name || '');
      setAddressSuggestions([]);
      setAddressError('');
    } catch {
      if (selection === addressSelectionRef.current) setAddressError('No se pudo obtener la dirección. Intenta con otra.');
    } finally {
      if (selection === addressSelectionRef.current) setAddressSelecting(false);
    }
  };

  const moveAddressPin = (latitude: number, longitude: number) => {
    const selection = ++addressSelectionRef.current;
    if (pinTimerRef.current) clearTimeout(pinTimerRef.current);
    setAddressForm(current => ({ ...current, latitude: String(latitude), longitude: String(longitude) }));
    setAddressError('');
    setPinStatus('loading');
    pinTimerRef.current = setTimeout(async () => {
      pinTimerRef.current = null;
      try {
        const google = await ensureGoogleMapsScript();
        if (!google?.maps?.Geocoder) throw new Error('Geocoder unavailable');
        const result = await new google.maps.Geocoder().geocode({ location: { lat: latitude, lng: longitude } });
        if (selection !== addressSelectionRef.current) return;
        const address = result.results?.find((item: any) => item.address_components?.some((component: any) => component.types?.includes('route')));
        if (!address?.formatted_address) throw new Error('No street address found');
        const component = (types: string[]) => address.address_components?.find((item: any) => item.types?.some((type: string) => types.includes(type)))?.long_name || '';
        setAddressForm(current => ({ ...current, street: component(['route']),
          number: numberEditedRef.current ? current.number : component(['street_number']),
          neighborhood: component(['sublocality', 'neighborhood']), city: component(['locality']),
          state: component(['administrative_area_level_1']), zipCode: component(['postal_code']),
          country: component(['country']) || 'México' }));
        setAddressQuery(address.formatted_address);
        setPinStatus('idle');
      } catch {
        if (selection === addressSelectionRef.current) setPinStatus('failed');
      }
    }, 700);
  };

  const closeAddressModal = () => {
    addressSelectionRef.current += 1;
    cancelPinLookup();
    placesSourceRef.current?.cancel();
    setAddressModalOpen(false);
  };

  const openAddressModal = () => {
    addressSelectionRef.current += 1;
    cancelPinLookup();
    numberEditedRef.current = false;
    placesSourceRef.current?.cancel();
    setAddressBusy(false);
    setAddressSelecting(false);
    setAddressForm({ ...emptyAddressForm });
    setAddressQuery('');
    setAddressSuggestions([]);
    setAddressError('');
    setAddressModalOpen(true);
  };

  const saveAddress = async () => {
    if (!token || savingAddress) return;
    if (pinStatus !== 'idle') {
      setAddressError(pinStatus === 'loading' ? 'Espera a que se actualice la dirección.' : 'Selecciona otra dirección o ajusta el pin para intentar de nuevo.');
      return;
    }
    if (!addressForm.street.trim() || !addressForm.latitude || !addressForm.longitude) {
      setAddressError('Busca y selecciona una dirección de las sugerencias.');
      return;
    }
    if (!addressForm.number.trim()) {
      setAddressError('Escribe el número de domicilio o S/N si no tiene número.');
      return;
    }
    setSavingAddress(true);
    setAddressError('');
    try {
      const result = await requestJson<any>({
        apiBase, path: '/customer/addresses', token,
        options: {
          method: 'POST',
          body: JSON.stringify({
            street: addressForm.street.trim(), number: addressForm.number.trim(),
            apartment: addressForm.apartment.trim() || undefined,
            neighborhood: addressForm.neighborhood.trim() || 'Colonia',
            city: addressForm.city.trim() || 'Ciudad', state: addressForm.state.trim() || 'Estado',
            zipCode: addressForm.zipCode.trim() || '00000', country: addressForm.country.trim() || 'MX',
            reference: addressForm.reference.trim() || undefined,
            latitude: Number(addressForm.latitude), longitude: Number(addressForm.longitude),
            isDefault: addresses.length === 0,
          }),
        },
        fallbackMessage: 'No se pudo guardar la dirección.',
      });
      setAddresses((current: any[]) => [result.data, ...current]);
      closeAddressModal();
    } catch (e) {
      setAddressError(e instanceof Error ? e.message : 'No se pudo guardar la dirección.');
    } finally {
      setSavingAddress(false);
    }
  };

  const removeAddress = async (id: string) => {
    if (!token || deletingAddressId) return;
    setDeletingAddressId(id);
    try {
      await requestJson<any>({ apiBase, path: `/customer/addresses/${id}`, token, options: { method: 'DELETE' }, fallbackMessage: 'No se pudo eliminar la dirección.' });
      setAddresses((current: any[]) => current.filter((address) => address.id !== id));
      setAddressToDelete(null);
    } catch {
      setDeleteAddressError('No se pudo eliminar la dirección. Intenta de nuevo.');
    } finally {
      setDeletingAddressId(null);
    }
  };

  const logout = async () => {
    try {
      if (await logoutStoredSession(apiBase, storageKey, token) !== 'closed' || readStoredSession(storageKey).token) return;
    } catch {
      window.alert('No se pudo confirmar el cierre de sesión. Revisa tu conexión e inténtalo de nuevo; tu sesión sigue activa.');
      return;
    }
    await revokeCustomerPush().catch(() => {});
    setToken(''); setUser(null); setOrders([]); setAddresses([]);
    window.dispatchEvent(new Event('sadel:session-changed'));
    setOrdersPage(1); setOrdersPageLoading(false); setOrdersTotal(0); setOrdersSummary({ active: 0, completed: 0 });
    setOrdersLoading(true); setOrdersLoadFailed(false);
    markSessionClosedNotice();
    router.replace('/');
  };

  const changeOrdersPage = (nextPage: number) => {
    if (ordersPageLoading) return;
    const totalPages = Math.max(1, Math.ceil(ordersTotal / ORDERS_PAGE_SIZE));
    const target = Math.min(totalPages, Math.max(1, Math.trunc(nextPage)));
    if (!Number.isFinite(target) || target === ordersPage) return;
    setOrdersPageLoading(true);
    setOrdersPage(target);
    // La paginación se usa al final del historial: al cambiar de página
    // regresamos hasta el inicio real del documento, no solo a #pedidos.
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    });
  };

  const openProfileEditor = () => {
    setEditForm({ name: user?.name || '', lastName: user?.lastName || '', photoSource: null });
    setEditError('');
    setEditOpen(true);
  };

  const pickProfilePhoto = async (file?: File) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setEditError('Selecciona un PNG, JPG o WebP de hasta 2 MiB.');
      return;
    }
    setEditError('');
    try {
      const source = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      setEditForm(current => ({ ...current, photoSource: source }));
    } catch {
      setEditError('No se pudo leer la imagen. Intenta con otra.');
    }
  };

  const saveProfile = async () => {
    if (!token || editSaving || !user) return;
    const name = editForm.name.trim();
    const lastName = editForm.lastName.trim();
    if (!name) { setEditError('Escribe tu nombre.'); return; }
    setEditSaving(true);
    setEditError('');
    try {
      let profilePhoto: string | undefined;
      if (editForm.photoSource) {
        const uploaded = await requestJson<any>({
          apiBase, path: '/uploads/images', token,
          options: { method: 'POST', body: JSON.stringify({ kind: 'customer-avatar', source: editForm.photoSource, fileName: 'avatar' }) },
          fallbackMessage: 'No se pudo subir la foto.',
        });
        profilePhoto = uploaded.data?.url;
      }
      const result = await requestJson<any>({
        apiBase, path: '/customer/profile', token,
        options: { method: 'PATCH', body: JSON.stringify({ name, lastName: lastName || null, ...(profilePhoto ? { profilePhoto } : {}) }) },
        fallbackMessage: 'No se pudo guardar el perfil.',
      });
      const updated = result.data;
      const next: AuthUser = {
        ...user,
        name: updated.name,
        lastName: updated.lastName,
        phone: updated.phone,
        profilePhoto: updated.profilePhoto,
      };
      setUser(next);
      persistStoredSession({ storageKey, apiBase, token, user: next });
      setEditOpen(false);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : 'No se pudo guardar el perfil.');
    } finally {
      setEditSaving(false);
    }
  };

  return <main className="wl-account wl-page-shell min-h-screen text-[#211c18]">
    <PageHeader />
    <div className={`mx-auto max-w-3xl space-y-6 px-4 py-6 pb-32 ${section === 'perfil' ? 'wl-profile-content' : section === 'pedidos' ? 'wl-orders-content' : section === 'fidelidad' ? 'wl-fidelity-content' : ''}`}>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {!sessionReady ? <p role="status" className="wl-fidelity-message">Consultando tu sesión…</p> : !token ? null : <>
        {section === 'soporte' && <CustomerSupport token={token} orders={orders} />}
        {section === 'fidelidad' && <>
          {loyaltyError && !loyalty ? <p role="alert" className="wl-fidelity-message">No se pudo consultar el programa de fidelidad.</p>
          : !loyalty ? <p role="status" className="wl-fidelity-message">Consultando tu tarjeta…</p>
          : !loyalty.enabled && !loyalty.redemptionEnabled ? <div className="wl-fidelity-card wl-premium-empty"><Award aria-hidden="true" /><h3>Programa no disponible</h3><p>El restaurante aún no ha activado su tarjeta de fidelidad.</p></div>
          : <>
            {loyaltyError && <p role="status" className="wl-fidelity-note">No se pudo actualizar tu tarjeta. <button type="button" className="underline" onClick={() => setLoyaltyRevision(value => value + 1)}>Reintentar</button></p>}
            {!loyalty.enabled && <p role="status" className="wl-fidelity-note">Programa en pausa. Tus sellos y premios se conservan.</p>}

            {/* Progreso fuera de la tarjeta, claro y confiable */}
            <div className="wl-loyalty-progress-panel">
              <div className="wl-loyalty-progress-top">
                <h2>Tu progreso</h2>
                <span className="wl-loyalty-progress-badge">{loyalty.stamps} <small>/ {loyalty.stampGoal} sellos</small></span>
              </div>
              <div className="wl-loyalty-progress-track" role="progressbar" aria-label="Progreso de sellos" aria-valuemin={0} aria-valuemax={loyalty.stampGoal} aria-valuenow={Math.min(loyalty.stamps, loyalty.stampGoal)}>
                <span style={{ width: `${Math.min(100, (loyalty.stamps / Math.max(1, loyalty.stampGoal)) * 100)}%` }} />
              </div>
              <p className="wl-loyalty-progress-copy">
                {loyalty.cardState === 'reserved'
                  ? 'Recompensa en uso en un pedido en curso'
                  : loyalty.cardState === 'completed' || loyalty.stamps >= loyalty.stampGoal
                    ? `${loyalty.cardSequence ? `Tarjeta #${loyalty.cardSequence} completada. ` : ''}Recompensa disponible para tu próxima compra`
                    : `Faltan ${loyalty.stampGoal - loyalty.stamps} ${loyalty.stampGoal - loyalty.stamps === 1 ? 'sello' : 'sellos'} para tu recompensa`}
              </p>
            </div>

            <div className="wl-fidelity-card">
              <LoyaltyCard logoUrl={loyalty.brand?.logo || officialLogo.src} fallbackLogoUrl={officialLogo.src} name={loyalty.brand?.name} logoOnDark={!loyalty.brand?.logo} goal={loyalty.stampGoal} stamps={loyalty.stamps} reward={loyalty.rewardDescription} terms={loyalty.stampTerms} onStampClick={index => setSelectedStamp({ index, detail: loyalty.stampDetails?.[index] || null })} />
            </div>

            {/* Recompensa destacada y, debajo, la acción para acumular sellos. */}
            <section className="wl-reward-feature" aria-label="Tu recompensa">
              <RewardImage key={loyalty.rewardProductImage || 'gift'} src={loyalty.rewardKind === 'PRODUCT' ? loyalty.rewardProductImage : null} />
              <div className="min-w-0">
                <small className="wl-reward-feature-kicker">Tu recompensa</small>
                <b className="wl-reward-feature-value">{loyalty.rewardDescription || 'Tu próxima recompensa'}</b>
              </div>
            </section>

            {loyalty.enabled && <button type="button" className="wl-loyalty-qr-trigger" onClick={() => setShowLoyaltyQr(true)}><QrCode aria-hidden="true" /><span><strong>Mostrar QR en caja</strong><small>Recibe un sello por tu compra en el local</small></span></button>}

            {/* Historial de tarjetas / recompensas obtenidas */}
            <section className="wl-loyalty-history" aria-label="Historial de recompensas">
              <header className="wl-loyalty-history-head">
                <div><span className="wl-kicker">Tu historial</span><h3>Recompensas obtenidas</h3></div>
                {!!loyalty.completedCount && <span className="wl-loyalty-history-count">{loyalty.completedCount} en total</span>}
              </header>
              {Array.isArray(loyalty.history) && loyalty.history.length > 0 ? (
                <div className="wl-loyalty-history-list">
                  {loyalty.history.map((item: LoyaltyHistoryItem) => (
                    <article key={item.sequence} className="wl-loyalty-history-item">
                      <span className={`wl-loyalty-history-icon ${item.redeemed ? 'is-redeemed' : ''}`}><Award aria-hidden="true" /></span>
                      <div className="min-w-0">
                        <strong>{item.rewardDescription || 'Recompensa WingsLab'}</strong>
                        <p>
                          Tarjeta #{item.sequence} · {item.stamps} de {item.goal} compras
                          {item.completedAt ? ` · ${new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Mexico_City' }).format(new Date(item.completedAt))}` : ''}
                        </p>
                      </div>
                      <span className={`wl-loyalty-history-status ${item.redeemed ? 'is-redeemed' : item.reserved ? 'is-reserved' : ''}`}>
                        {item.redeemed ? 'Obtenida' : item.reserved ? 'En uso' : 'Disponible'}
                      </span>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="wl-loyalty-history-empty"><Award aria-hidden="true" /><p>Cuando completes tu primera tarjeta, aquí verás el registro de tu recompensa.</p></div>
              )}
            </section>

            <section className="wl-card-explanation" aria-labelledby="loyalty-how-title">
              <h3 id="loyalty-how-title">Cómo funciona</h3>
              <ol className="wl-card-explanation-steps">
                <li><strong>Sellos:</strong> ganas 1 por cada pedido completado. Los cancelados no cuentan.</li>
                <li><strong>Recompensa:</strong> al completar la tarjeta puedes usarla en el carrito o guardarla.</li>
                <li><strong>Canje:</strong> una recompensa por pedido. Las demás quedan guardadas y no se combina con promociones.</li>
              </ol>
              {Number(loyalty.availableRewards) > 0 && (
                <p className="wl-card-explanation-note is-highlight">
                  <strong>Tienes {loyalty.availableRewards === 1 ? '1 recompensa disponible' : `${loyalty.availableRewards} recompensas disponibles`}.</strong>{' '}
                  Puedes usar una ahora y guardar las demás.
                </p>
              )}
              {loyalty.reserved && (
                <p className="wl-card-explanation-note">
                  <strong>Recompensa en uso.</strong> Está reservada en un pedido en curso; si se cancela, volverá a estar disponible.
                </p>
              )}
              {!loyalty.redemptionEnabled && (
                <p className="wl-card-explanation-note">
                  El canje aún no está disponible. Tus sellos y recompensas se conservan.
                </p>
              )}
            </section>
          </>}
        </>}
        {section === 'perfil' && <>
          <div className="wl-profile-grid">
            <div className="wl-profile-main">
              <section className="wl-profile-card wl-profile-hero" aria-label="Datos de tu cuenta">
                <span className="wl-profile-hero-glow wl-profile-hero-glow--one" aria-hidden="true" />
                <span className="wl-profile-hero-glow wl-profile-hero-glow--two" aria-hidden="true" />
                <div className="relative">
                  <div className="wl-profile-hero-top">
                    <div className="wl-profile-avatar-wrap">
                      <div className="wl-profile-avatar">
                        {user?.profilePhoto ? <img src={user.profilePhoto} alt="" /> : <span>{profileInitials(fullName(user), user?.phone || '')}</span>}
                      </div>
                      <label className="wl-profile-avatar-camera" aria-label="Cambiar foto de perfil">
                        <Camera aria-hidden="true" />
                        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void pickProfilePhoto(file).then(() => setEditOpen(true)); event.target.value = ''; }} />
                      </label>
                    </div>
                    <div className="wl-profile-hero-identity">
                      <p className="wl-profile-hero-kicker">Tu cuenta WingsLab</p>
                      <h2>{fullName(user)}</h2>
                      <p className="wl-profile-member"><Star aria-hidden="true" />{memberSinceLabel(user?.createdAt)}</p>
                    </div>
                  </div>
                  <div className="wl-profile-facts">
                    <div className="wl-profile-fact">
                      <span className="wl-profile-fact-icon"><Smartphone aria-hidden="true" /></span>
                      <div><span>Teléfono</span><strong>{user?.phone || '—'}</strong></div>
                    </div>
                    <div className="wl-profile-fact">
                      <span className="wl-profile-fact-icon"><PackageCheck aria-hidden="true" /></span>
                      <div><span>Pedidos realizados</span><strong>{customerStats ? customerStats.totalOrders : '—'}</strong></div>
                    </div>
                  </div>
                  <button type="button" className="wl-profile-cta" onClick={openProfileEditor}><Pencil aria-hidden="true" /> Editar perfil</button>
                </div>
              </section>

              <section className="wl-profile-card" aria-label="Mis direcciones">
                <header className="wl-profile-card-head">
                  <div className="wl-profile-card-title"><span className="wl-profile-card-icon"><MapPin aria-hidden="true" /></span><h3>Mis direcciones</h3></div>
                </header>
                <div className="wl-profile-list">
                  {addresses.length ? addresses.map((address: any) => (
                    <div key={address.id} className="wl-profile-address">
                      <span className="wl-profile-address-icon"><MapPin aria-hidden="true" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="wl-profile-address-title">{addressLabel(address)}</p>
                        <p className="wl-profile-address-detail">{addressDetail(address)}</p>
                      </div>
                      <button type="button" className="wl-profile-icon-button wl-profile-icon-button--delete" onClick={() => { setDeleteAddressError(''); setAddressToDelete({ id: address.id, label: addressLabel(address) }); }} disabled={!!deletingAddressId} aria-label="Eliminar dirección">
                        {deletingAddressId === address.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                      </button>
                    </div>
                  )) : <p className="wl-profile-empty">Aún no tienes direcciones guardadas.</p>}
                </div>
                <div className="wl-profile-card-foot">
                  <button type="button" className="wl-profile-add" onClick={openAddressModal}><Plus aria-hidden="true" /> Agregar nueva dirección</button>
                </div>
              </section>
            </div>

            <div className="wl-profile-side">
              {token && <OrderNotificationSettings key={user?.id} token={token} />}
              <section className="wl-profile-card wl-profile-logout-card" aria-label="Sesión">
                <button type="button" className="wl-profile-logout" onClick={logout}>
                  <LogOut aria-hidden="true" /> Cerrar sesión de forma segura
                </button>
              </section>
            </div>
          </div>
        </>}
        {section === 'pedidos' && <>
          <section className="wl-orders-dashboard" aria-label="Resumen de tus pedidos">
            <div className="wl-orders-dashboard-head">
              <span className="wl-orders-dashboard-icon"><ReceiptText aria-hidden="true" /></span>
              <div>
                <p>WingsLab · Tu actividad</p>
                <h1>Historial de pedidos</h1>
              </div>
            </div>
            <div className="wl-orders-dashboard-grid">
              <div><span>En curso</span><strong>{ordersLoading ? '—' : ordersSummary.active}</strong></div>
              <div><span>Completados</span><strong>{ordersLoading ? '—' : ordersSummary.completed}</strong></div>
            </div>
          </section>
          <div id="pedidos">{ordersLoading ? <p role="status" className="wl-fidelity-message">Cargando tus pedidos…</p> : ordersLoadFailed && orders.length === 0 ? <p role="alert" className="wl-fidelity-message">No se pudieron cargar tus pedidos. Revisa tu conexión; volveremos a intentarlo.</p> : <>{ordersLoadFailed && <p role="status" className="wl-fidelity-message">No se pudieron actualizar tus pedidos. Comprueba tu conexión.</p>}<OrdersView sortedOrders={orders} setSelectedOrderId={setSelected} setIsDetailModalOpen={setDetailOpen} formatCurrency={money} formatDate={formatOrderDate} StatusBadge={({ status }) => <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-800">{getOrderStatusLabel(status)}</span>} pagination={{ page: ordersPage, totalPages: Math.max(1, Math.ceil(ordersTotal / ORDERS_PAGE_SIZE)), totalItems: ordersTotal, pageSize: ORDERS_PAGE_SIZE, loading: ordersPageLoading, onPageChange: changeOrdersPage }} /></>}</div>
        </>}
      </>}
    </div>
    {showLoyaltyQr && loyalty && (
      <dialog
        ref={qrDialogRef}
        className="wl-loyalty-dialog wl-premium-dialog"
        aria-label="Código para compras en el local"
        onClose={() => setShowLoyaltyQr(false)}
        onClick={event => { if (event.target === event.currentTarget) qrDialogRef.current?.close(); }}
      >
        <LoyaltyQrPanel
          onClose={() => qrDialogRef.current?.close()}
          onRefresh={() => setLoyaltyRevision(value => value + 1)}
          brand={loyalty.brand}
          fallbackLogoUrl={officialLogo.src}
        />
      </dialog>
    )}
    {!authOpen && !detailOpen && !selectedStamp && !showLoyaltyQr && <CustomerNavigation active={section} onAuthenticated={(nextToken, nextUser) => { setToken(nextToken); setUser(nextUser); }} onLogout={logout} />}
    {selectedStamp && <div className="fixed inset-0 z-[90] flex items-center justify-center bg-neutral-950/60 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-md" onClick={() => setSelectedStamp(null)}>
      <section role="dialog" aria-modal="true" aria-labelledby="stamp-detail-title" className="wl-stamp-modal" onClick={event => event.stopPropagation()}>
        <div className="wl-stamp-modal-hero">
          <div className="wl-stamp-modal-top">
            <div className="wl-stamp-modal-brand">
              <img src={officialLogo.src} alt="WingsLab" />
              <span>Lealtad</span>
            </div>
            <button autoFocus type="button" aria-label="Cerrar detalle del sello" onClick={() => setSelectedStamp(null)} className="wl-stamp-modal-close">
              <X aria-hidden="true" />
            </button>
          </div>
          <div className="wl-stamp-modal-summary">
            <span className="wl-stamp-modal-medal" aria-hidden="true"><Award /></span>
            <div className="min-w-0">
              <span className="wl-stamp-modal-kicker">Tarjeta de lealtad WingsLab</span>
              <h2 id="stamp-detail-title">Sello {selectedStamp.index + 1}</h2>
              <span className="wl-stamp-modal-subtitle">Un sello WingsLab a tu nombre</span>
            </div>
          </div>
        </div>
        <div className="wl-stamp-modal-body">
          {selectedStamp.detail ? <>
            <div className="wl-stamp-modal-source">
              <span className="wl-stamp-modal-source-icon" aria-hidden="true">
                {selectedStamp.detail.source === 'IN_PERSON' ? <Store /> : <ReceiptText />}
              </span>
              <span className="wl-stamp-modal-source-copy">
                <strong>{selectedStamp.detail.source === 'IN_PERSON' ? 'Compra en tienda' : selectedStamp.detail.order ? 'Pedido asociado' : 'Información del pedido no disponible'}</strong>
                <small>{selectedStamp.detail.source === 'IN_PERSON' ? 'Compra registrada en caja WingsLab' : selectedStamp.detail.order ? 'Sello ganado por tu pedido' : 'Consulta el detalle en tu historial'}</small>
              </span>
              {selectedStamp.detail.order && <span className="wl-stamp-modal-status">{getOrderStatusLabel(selectedStamp.detail.order.status)}</span>}
            </div>
            <dl className="wl-stamp-modal-details">
              {selectedStamp.detail.earnedAt && <div className="wl-stamp-modal-row"><dt>Fecha del sello</dt><dd>{formatOrderDate(selectedStamp.detail.earnedAt)}</dd></div>}
              {selectedStamp.detail.order && <>
                <div className="wl-stamp-modal-row"><dt>Pedido</dt><dd>{selectedStamp.detail.order.number ? `#${String(selectedStamp.detail.order.number).padStart(2, '0')}` : selectedStamp.detail.order.reference}</dd></div>
                <div className="wl-stamp-modal-row"><dt>Estado</dt><dd>{getOrderStatusLabel(selectedStamp.detail.order.status)}</dd></div>
              </>}
              {selectedStamp.detail.source === 'IN_PERSON' && <div className="wl-stamp-modal-row"><dt>Origen</dt><dd>Tienda WingsLab</dd></div>}
            </dl>
            {selectedStamp.detail.order && <div className="wl-stamp-modal-total"><span>Total del pedido</span><strong>{money(selectedStamp.detail.order.total)}</strong></div>}
            {selectedStamp.detail.source === 'IN_PERSON' && selectedStamp.detail.visitTotal != null && <div className="wl-stamp-modal-total"><span>Total de compra</span><strong>{money(selectedStamp.detail.visitTotal)}</strong></div>}
          </> : <div className="wl-stamp-modal-empty">No hay información individual disponible para este sello.</div>}
          <div className="wl-stamp-modal-footer">
            <div className="wl-stamp-modal-note">WingsLab · Gracias por tu preferencia</div>
            <button type="button" className="wl-stamp-modal-done" onClick={() => setSelectedStamp(null)}>Entendido</button>
          </div>
        </div>
      </section>
    </div>}
    {addressToDelete && <div className="wl-auth wl-address-delete-overlay" role="dialog" aria-modal="true" aria-labelledby="delete-address-title" aria-describedby="delete-address-description" onClick={() => { if (!deletingAddressId) setAddressToDelete(null); }} onKeyDown={(event) => { if (event.key === 'Escape' && !deletingAddressId) setAddressToDelete(null); }}>
      <section className="wl-auth-sheet wl-address-delete-sheet" onClick={(event) => event.stopPropagation()}>
        <span className="wl-address-delete-icon"><Trash2 aria-hidden="true" /></span>
        <h2 id="delete-address-title">¿Eliminar dirección?</h2>
        <p id="delete-address-description">Se eliminará <strong>{addressToDelete.label}</strong> de tus direcciones guardadas.</p>
        {deleteAddressError && <p role="alert" className="wl-auth-error">{deleteAddressError}</p>}
        <div className="wl-address-delete-actions">
          <button type="button" className="wl-addr-cancel" autoFocus disabled={!!deletingAddressId} onClick={() => setAddressToDelete(null)}>Cancelar</button>
          <button type="button" className="wl-addr-save" disabled={!!deletingAddressId} onClick={() => void removeAddress(addressToDelete.id)}>{deletingAddressId ? 'Eliminando…' : 'Sí, eliminar'}</button>
        </div>
      </section>
    </div>}
    {detailOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/60 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm sm:py-6" onMouseDown={event => { if (event.target === event.currentTarget) setDetailOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="account-order-detail-title" className="relative max-h-full w-full max-w-[480px] overflow-y-auto overscroll-contain rounded-[28px] bg-[#faf9f8] shadow-[0_30px_100px_rgba(0,0,0,0.25)] dark:bg-zinc-950">
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-black/5 bg-[#faf9f8]/95 px-5 py-4 backdrop-blur-md dark:border-white/10 dark:bg-zinc-950/95 sm:px-6">
            <div><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-600 dark:text-red-400">Tu pedido</p><h2 id="account-order-detail-title" className="text-lg font-bold tracking-tight text-neutral-950 dark:text-white">Detalles del pedido</h2></div>
            <button type="button" autoFocus onClick={() => setDetailOpen(false)} aria-label="Cerrar detalles del pedido" className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-neutral-600 shadow-sm ring-1 ring-black/5 transition hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 dark:bg-zinc-800 dark:text-zinc-100"><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
          {!detail ? <p role={detailError ? 'alert' : 'status'} className="p-6 text-sm text-neutral-600 dark:text-zinc-300">{detailError ? 'No se pudo cargar el pedido. Cierra el detalle e inténtalo de nuevo.' : 'Cargando pedido…'}</p> : (
            <div className="space-y-4 px-4 py-5 sm:px-6">
              <div className="flex items-center gap-4 rounded-[22px] border border-white bg-gradient-to-r from-red-50/80 to-white p-4 shadow-[0_4px_18px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:from-zinc-900 dark:to-zinc-900">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-neutral-950 text-lg font-black text-white">{(detail.restaurant?.name || 'WingsLab').slice(0, 2).toUpperCase()}</div>
                <div className="min-w-0"><h3 className="truncate text-lg font-bold tracking-tight text-neutral-950 dark:text-white">{detail.restaurant?.name || 'WingsLab'}</h3><p className="mt-1 text-xs text-neutral-500 dark:text-zinc-400">{formatOrderDate(detail.createdAt)} · {detail.dailyCounter != null ? `Pedido #${String(detail.dailyCounter).padStart(2, '0')}` : 'Número de pedido no disponible'}</p><span className="mt-2 inline-flex rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300">{getOrderStatusLabel(detail.status)}</span></div>
              </div>
              <div className="space-y-5 rounded-[22px] border border-neutral-100 bg-white p-5 shadow-[0_4px_18px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900">
                <h3 className="text-sm font-bold text-neutral-950 dark:text-white">Resumen del pedido</h3>
                <div className="space-y-4">{(detail.items || []).map((item: any) => <div key={item.id} className="flex gap-3 text-sm">
                  <span className="flex h-8 min-w-8 items-center justify-center rounded-xl bg-red-50 px-2 text-xs font-bold text-red-700 dark:bg-red-950/50 dark:text-red-300">{item.quantity}×</span>
                  <div className="min-w-0"><p className="font-medium text-neutral-900 dark:text-zinc-100">{item.product?.name || item.productName || 'Producto'}</p>{item.options?.length > 0 && <p className="mt-0.5 text-xs text-neutral-500 dark:text-zinc-400">{item.options.map((option: any) => option.name).join(' · ')}</p>}{item.weightG && <p className="mt-0.5 text-xs text-neutral-500 dark:text-zinc-400">{item.weightG >= 1000 ? `${item.weightG / 1000} kg` : `${item.weightG} g`}</p>}{item.specialInstructions && <p className="mt-1 text-xs text-neutral-500 dark:text-zinc-400">Nota: {item.specialInstructions}</p>}</div>
                </div>)}</div>
                <div className="space-y-3 border-t border-dashed border-neutral-200 pt-5 text-sm dark:border-zinc-700">
                  {detail.subtotal != null && <div className="flex justify-between gap-3 text-neutral-600 dark:text-zinc-300"><span>Subtotal</span><span className="font-medium">{money(Number(detail.subtotal))}</span></div>}
                  {detail.deliveryFee != null && <div className="flex justify-between gap-3 text-neutral-600 dark:text-zinc-300"><span>Costo de envío</span><span className="font-medium">{money(Number(detail.deliveryFee))}</span></div>}
                  {Number(detail.serviceFee) > 0 && <div className="flex justify-between gap-3 text-neutral-600 dark:text-zinc-300"><span>Tarifa de servicio</span><span className="font-medium">{money(Number(detail.serviceFee))}</span></div>}
                  {Number(detail.promoDiscountAmount) > 0 && <div className="flex justify-between gap-3 font-semibold text-sky-700 dark:text-sky-300"><span>Descuento{detail.promoCode ? ` (${detail.promoCode})` : ''}</span><span>-{money(Number(detail.promoDiscountAmount))}</span></div>}
                  <div className="flex justify-between gap-3 border-t border-dashed border-neutral-200 pt-4 text-lg font-bold text-neutral-950 dark:border-zinc-700 dark:text-white"><span>Total del pedido</span><span className="text-red-700 dark:text-red-400">{money(Number(detail.totalAmount))}</span></div>
                </div>
              </div>
              <div className="space-y-3 rounded-[22px] border border-neutral-100 bg-white p-5 shadow-[0_4px_18px_rgba(0,0,0,0.04)] dark:border-zinc-800 dark:bg-zinc-900">
                <h3 className="text-sm font-bold text-neutral-950 dark:text-white">{detail.fulfillmentType === 'PICKUP' ? 'Recolección y pago' : 'Entrega y pago'}</h3>
                <p className="text-sm text-neutral-700 dark:text-zinc-300">{detail.fulfillmentType === 'PICKUP' ? (detail.restaurant?.address || 'Recoger en WingsLab') : detail.address ? [detail.address.street, detail.address.number, detail.address.apartment, detail.address.neighborhood, detail.address.city, detail.address.state, detail.address.zipCode].filter(Boolean).join(', ') : 'Dirección no disponible'}</p>
                <p className="text-sm text-neutral-700 dark:text-zinc-300">{detail.paymentMethod === 'CASH' ? 'Efectivo' : detail.paymentMethod === 'CREDIT_CARD' ? 'Tarjeta' : 'Método de pago anterior'}{detail.paymentStatus === 'COMPLETED' || detail.paymentStatus === 'PAID' ? ' · Pagado' : detail.paymentStatus === 'PENDING' ? ' · Pago pendiente' : ''}</p>
              </div>
              {detail.fulfillmentType !== 'PICKUP' && (detail.deliveryPin || detail.handoverPin) && ['READY', 'PICKED_UP', 'IN_TRANSIT'].includes(detail.status) && <div className="rounded-3xl border border-indigo-100 bg-indigo-50/50 p-5 text-center dark:border-indigo-900 dark:bg-indigo-950/30"><p className="text-[10px] font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">Código de entrega</p><p className="mt-2 font-mono text-4xl font-black tracking-[0.25em] text-indigo-950 dark:text-indigo-200">{detail.deliveryPin || detail.handoverPin}</p><p className="mt-2 text-xs text-neutral-500 dark:text-zinc-400">Proporciona este código al repartidor al recibir tu pedido.</p></div>}
              {detail.notes && <div className="rounded-[22px] border border-neutral-100 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"><h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-zinc-400">Notas del pedido</h3><p className="mt-2 whitespace-pre-line text-sm text-neutral-700 dark:text-zinc-300">{detail.notes}</p></div>}
            </div>
          )}
        </section>
      </div>
    )}
    {addressModalOpen && (
      <div className="wl-auth wl-addr-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-[fadeIn_0.2s_ease-out]" style={addressViewport ? { top: addressViewport.top, height: addressViewport.height, bottom: 'auto' } : undefined} role="dialog" aria-modal="true" aria-labelledby="address-modal-title" onClick={closeAddressModal}>
        <section className="wl-auth-sheet relative flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden" onClick={(event) => event.stopPropagation()}>
          <button type="button" onClick={closeAddressModal} className="wl-addr-close absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-600 transition active:scale-95" aria-label="Cerrar"><X className="h-5 w-5" strokeWidth={2.5} /></button>
          <div className="wl-auth-scroll overflow-y-auto overflow-x-hidden flex-1">
            <div className="wl-auth-body wl-addr-body">
              <div className="wl-auth-intro"><h3 id="address-modal-title">Nueva dirección</h3><p>Encuentra tu dirección para recibir tus pedidos.</p></div>
              <div className="wl-addr-fields">
                <div className="wl-auth-field grid gap-1.5">
                  <label htmlFor="account-address-search">Buscar dirección</label>
                  <div className="relative">
                    <span className="wl-auth-field-icon" aria-hidden="true"><Search /></span>
                    <input id="account-address-search" type="search" value={addressQuery} onChange={(event) => searchAddresses(event.target.value)} placeholder="Calle, número, colonia…" autoComplete="off" aria-expanded={addressSuggestions.length > 0} aria-controls="account-address-suggestions" aria-autocomplete="list" />
                  </div>
                  {(addressBusy || addressSelecting) && <small className="wl-addr-search-status" role="status">{addressSelecting ? 'Ubicando dirección…' : 'Buscando direcciones…'}</small>}
                  {addressSuggestions.length > 0 && (
                    <div id="account-address-suggestions" className="wl-profile-suggestions wl-addr-suggestions">
                      {addressSuggestions.map((suggestion) => (
                        <button type="button" key={suggestion.place_id} onClick={() => void selectAddressSuggestion(suggestion)}>
                          <MapPin aria-hidden="true" /><span>{suggestion.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <label className="wl-auth-field grid gap-1.5"><span>Número de domicilio</span><div className="relative"><span className="wl-auth-field-icon" aria-hidden="true"><MapPin /></span><input value={addressForm.number} onChange={(event) => { numberEditedRef.current = true; setAddressForm(current => ({ ...current, number: event.target.value })); setAddressError(''); }} placeholder="Ej. 226 o S/N" autoComplete="off" /></div></label>
                {addressForm.latitude && addressForm.longitude ? (
                  <AddressPinMap latitude={Number(addressForm.latitude)} longitude={Number(addressForm.longitude)} onChange={moveAddressPin} />
                ) : null}
                {pinStatus === 'loading' && <p className="wl-addr-map-hint" role="status">Actualizando dirección…</p>}
                {pinStatus === 'failed' && <p className="wl-auth-error" role="alert">No pudimos obtener la dirección del pin. Muévelo de nuevo o selecciona otra dirección.</p>}
                {pinStatus === 'idle' && numberEditedRef.current && addressForm.latitude && <p className="wl-addr-map-hint">Conservamos el número que escribiste. Confirma que corresponda al pin.</p>}
                <label className="wl-auth-field grid gap-1.5"><span>Referencias <small>(opcional)</small></span><div className="relative"><span className="wl-auth-field-icon" aria-hidden="true"><MapPin /></span><input value={addressForm.reference} onChange={(e) => setAddressForm(current => ({ ...current, reference: e.target.value }))} placeholder="Ej. Casa azul, portón negro…" /></div></label>
              </div>
              {addressError && <p role="alert" className="wl-auth-error">{addressError}</p>}
              <div className="wl-addr-actions">
                <button type="button" onClick={closeAddressModal} className="wl-addr-cancel">Cancelar</button>
                <button type="button" onClick={() => void saveAddress()} disabled={savingAddress || addressSelecting || pinStatus !== 'idle'} className="wl-addr-save">{savingAddress ? <Loader2 className="mx-auto animate-spin" aria-hidden="true" /> : null}{savingAddress ? 'Guardando…' : 'Guardar dirección'}</button>
              </div>
            </div>
          </div>
        </section>
      </div>
    )}
    {editOpen && (
      <div className="wl-edit-profile-overlay" style={editViewport ? { top: editViewport.top, height: editViewport.height, bottom: 'auto' } : undefined} role="dialog" aria-modal="true" aria-labelledby="edit-profile-title" onClick={() => { if (!editSaving) setEditOpen(false); }}>
        <form className="wl-edit-profile-sheet" onSubmit={(event) => { event.preventDefault(); void saveProfile(); }} onClick={(event) => event.stopPropagation()}>
          <header className="wl-edit-profile-head">
            <div>
              <span className="wl-edit-profile-kicker">Mi cuenta</span>
              <h2 id="edit-profile-title">Editar perfil</h2>
              <p>Actualiza tu foto y tus datos personales.</p>
            </div>
            <button type="button" onClick={() => { if (!editSaving) setEditOpen(false); }} className="wl-edit-profile-close" aria-label="Cerrar edición de perfil">
              <X aria-hidden="true" />
            </button>
          </header>
          <div className="wl-edit-profile-scroll">
            <section className="wl-edit-profile-avatar-card" aria-label="Foto de perfil">
              <div className="wl-edit-profile-avatar-wrap">
                <div className="wl-profile-avatar wl-edit-profile-avatar">
                  {editForm.photoSource || user?.profilePhoto
                    ? <img src={editForm.photoSource || user?.profilePhoto || ''} alt="" />
                    : <span>{profileInitials(fullName(user), user?.phone || '')}</span>}
                </div>
                <label className="wl-profile-avatar-camera wl-edit-profile-camera" aria-label="Cambiar foto de perfil">
                  <Camera aria-hidden="true" />
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void pickProfilePhoto(file); event.target.value = ''; }} />
                </label>
              </div>
              <div className="wl-edit-profile-avatar-copy">
                <strong>Foto de perfil</strong>
                <p>Toca la cámara para elegir una foto nueva.</p>
                <small>PNG, JPG o WebP · máximo 2 MiB</small>
              </div>
            </section>
            <div className="wl-edit-profile-fields">
              <label className="wl-edit-profile-field">
                <span>Nombre</span>
                <div className="wl-edit-profile-input">
                  <UserRound aria-hidden="true" />
                  <input value={editForm.name} onChange={(event) => { setEditForm({ ...editForm, name: event.target.value }); if (editError) setEditError(''); }} onFocus={(event) => { const input = event.currentTarget; window.setTimeout(() => ensureEditFieldVisible(input), 280); }} placeholder="Tu nombre" autoComplete="given-name" maxLength={80} />
                </div>
              </label>
              <label className="wl-edit-profile-field">
                <span>Apellido</span>
                <div className="wl-edit-profile-input">
                  <UserRound aria-hidden="true" />
                  <input value={editForm.lastName} onChange={(event) => { setEditForm({ ...editForm, lastName: event.target.value }); if (editError) setEditError(''); }} onFocus={(event) => { const input = event.currentTarget; window.setTimeout(() => ensureEditFieldVisible(input), 280); }} placeholder="Tu apellido" autoComplete="family-name" maxLength={80} />
                </div>
              </label>
            </div>
            <div className="wl-edit-profile-phone">
              <span className="wl-edit-profile-phone-icon"><Smartphone aria-hidden="true" /></span>
              <div>
                <strong>Teléfono</strong>
                <p>{user?.phone || 'No disponible'}</p>
                <small>Se usa para iniciar sesión y no se puede cambiar aquí.</small>
              </div>
            </div>
            {editError && <p role="alert" className="wl-edit-profile-error">{editError}</p>}
          </div>
          <footer className="wl-edit-profile-footer">
            <button type="button" onClick={() => { if (!editSaving) setEditOpen(false); }} disabled={editSaving} className="wl-edit-profile-cancel">Cancelar</button>
            <button type="submit" disabled={editSaving} className="wl-edit-profile-save">
              {editSaving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
              {editSaving ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </footer>
        </form>
      </div>
    )}
    <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} apiBase={apiBase} onSuccess={(nextToken, nextUser) => { const stored = readStoredSession(storageKey); persistStoredSession({ storageKey, apiBase, token: stored.token || nextToken, user: stored.user || nextUser }); setToken(stored.token || nextToken); setUser(stored.user || nextUser); setAuthOpen(false); }} />
  </main>;
}
