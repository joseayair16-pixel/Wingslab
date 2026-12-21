'use client';

/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable react-hooks/exhaustive-deps */

import { useEffect, useRef, useState } from 'react';
import { Banknote, Bell, Camera, Check, Clock, CreditCard, History, Home, Link2, LogOut, MapPin, Moon, Navigation, Package, QrCode, Route, Store, UserRound, Wifi, WifiOff, X } from 'lucide-react';
import officialWordmark from '../../../../assets/wingslab-wordmark-red.png';
import officialWhiteWordmark from '../../../../assets/wingslab-wordmark.png';
import DeliveryRouteMap from '../../../../components/DeliveryRouteMap';
import DriverTurnByTurnOverlay from '../../../../components/DriverTurnByTurnOverlay';
import redWordmark from '../../../../assets/wingslab-wordmark-red.png';
import whiteWordmark from '../../../../assets/wingslab-wordmark.png';
import type { Html5Qrcode } from 'html5-qrcode';
import { useRouter } from 'next/navigation';
import { DriverAccountDashboard, type AccountDashboardState } from '../../../../lib/driver-account-dashboard';
import AvailableDeliveries from '../../AvailableDeliveries';
import DeliveryHistory from '../../DeliveryHistory';
import { DriverPullToRefresh } from '../../DriverPullToRefresh';
import { driverAccountPhase } from '../../../../lib/driver-account-phase';
import { driverReleaseCapability, getDriverDeliveryCountToday } from '../../../../lib/driver-delivery-account';
import { unsubscribeBrowserPush } from '@sadel/shared';
import { getDriverProfile, logoutDriver, readDriverSession } from '../../../../lib/driver-session';
import { useAvailableDeliveries } from '../../use-available-deliveries';
import { useDriverPushNotifications } from '../../../../hooks/useDriverPushNotifications';
import { driverLocationErrorMessage } from '../../../../lib/driver-location-message';
import { nativeAllowSleep, nativeKeepAwake, setupAndroidBackButton } from '../../../../lib/native';
import { DriverQrScanGate } from '../../../../lib/driver-qr-scan-gate';
import {
  optimizeRoute,
  orderReferenceToTime,
  reorderByTokens,
  extractTokenFromRaw,
  haversineKm,
} from '../../../../lib/route-optimizer';

interface DeliveryTicketData {
  id: string;
  orderReference: string;
  /** Número diario del pedido (01, 02…) como en el panel del restaurante. */
  dailyCounter?: number | null;
  status: string;
  totalAmount: number;
  deliveryFee?: number;
  paymentMethod: string;
  deliveryAddress: {
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    zipCode: string;
    country: string;
    reference?: string | null;
    latitude: number;
    longitude: number;
  };
  notes?: string | null;
  items?: Array<{
    id: string;
    quantity: number;
    weightG?: number | null;
    specialInstructions?: string | null;
    product: { name: string; image?: string | null };
    options: Array<{ name: string }>;
  }>;
  handoverPin?: string | null;
  driverArrivedAtCustomer?: string | null;
  isSupportDelivery?: boolean;
  isOwnDelivery?: boolean;
  supportRestaurant?: {
    id: string;
    name: string;
  } | null;
  restaurant: {
    name: string;
    phone: string;
    businessType?: string;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  customer: {
    name: string;
    lastName?: string | null;
    phone: string;
  };
}

interface ScannedDelivery {
  token: string;
  data: DeliveryTicketData;
  arrived: boolean;
  pickedUp: boolean;
  delivered: boolean;
  scannedAt: number;
  deliveredAt?: number;
}

/** Nombre completo del cliente (nombre + apellido cuando exista). */
function fullCustomerName(customer: { name?: string | null; lastName?: string | null } | null | undefined): string {
  const first = (customer?.name || '').trim();
  const last = (customer?.lastName || '').trim();
  return [first, last].filter(Boolean).join(' ') || 'Cliente';
}

function ReleaseConfirmation({ busy, darkMode, onCancel, onConfirm }: { busy: boolean; darkMode: boolean; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="driver-release-title" aria-describedby="driver-release-description"
      onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      className={`m-auto w-[calc(100%-2rem)] max-w-sm rounded-[28px] border p-6 shadow-2xl backdrop:bg-black/60 ${darkMode ? 'border-zinc-700 bg-zinc-900 text-white' : 'border-neutral-100 bg-white text-neutral-900'}`}>
      <span className={`grid h-14 w-14 place-items-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-400' : 'bg-red-50 text-red-600'}`}><Package className="h-6 w-6" aria-hidden="true" /></span>
      <h2 id="driver-release-title" className="mt-5 text-xl font-bold tracking-tight">¿Liberar pedido?</h2>
      <p id="driver-release-description" className={`mt-2 text-sm leading-relaxed ${darkMode ? 'text-zinc-300' : 'text-neutral-500'}`}>El pedido volverá a estar disponible para otro repartidor.</p>
      <button type="button" disabled={busy} onClick={onConfirm} className="mt-6 min-h-12 w-full rounded-2xl bg-red-600 px-4 text-sm font-bold text-white transition hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50">{busy ? 'Liberando…' : 'Sí, liberar pedido'}</button>
      <button type="button" autoFocus disabled={busy} onClick={onCancel} className={`mt-2 min-h-11 w-full rounded-2xl text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 disabled:opacity-50 ${darkMode ? 'text-zinc-300 hover:bg-zinc-800' : 'text-neutral-600 hover:bg-neutral-100'}`}>Cancelar</button>
    </dialog>
  );
}

function LocationInstructions({ darkMode }: { darkMode: boolean }) {
  return (
    <div className={`mt-3 rounded-2xl border px-4 py-3 text-xs leading-relaxed ${darkMode ? 'border-zinc-800 bg-zinc-950/40 text-zinc-300' : 'border-neutral-200 bg-neutral-50 text-neutral-600'}`}>
      <p className={`font-bold ${darkMode ? 'text-zinc-100' : 'text-neutral-900'}`}>Cómo activar la ubicación:</p>
      <ol className="mt-2 list-decimal space-y-1.5 pl-4">
        <li>En Android: <strong className={darkMode ? 'text-zinc-100' : 'text-neutral-900'}>Ajustes › Aplicaciones › WingsLab Reparto › Permisos › Ubicación</strong> y elige <strong className={darkMode ? 'text-zinc-100' : 'text-neutral-900'}>Permitir</strong>.</li>
        <li>En Chrome: toca el <strong className={darkMode ? 'text-zinc-100' : 'text-neutral-900'}>candado</strong> junto a la dirección › <strong className={darkMode ? 'text-zinc-100' : 'text-neutral-900'}>Permisos › Ubicación › Permitir</strong>.</li>
      </ol>
      <p className="mt-2">También verifica que la ubicación del teléfono esté encendida.</p>
    </div>
  );
}

export default function DeliveryTicket({ token, accountMode = false }: { token?: string; accountMode?: boolean }) {
  const router = useRouter();
  const accountController = useRef<DriverAccountDashboard | null>(null);
  const claimedToOpen = useRef<string | null>(null);
  const [claimConfirmation, setClaimConfirmation] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const [assignmentNotice, setAssignmentNotice] = useState<{ count: number } | null>(null);
  const [showOrderContents, setShowOrderContents] = useState(false);
  const driverPush = useDriverPushNotifications(accountMode);
  const [releaseEnabled, setReleaseEnabled] = useState(false);
  const [releasableVersions, setReleasableVersions] = useState<Record<string, string>>({});
  const [releasePrompt, setReleasePrompt] = useState<{ id: string; version: string } | null>(null);
  const [todayCount, setTodayCount] = useState<number | null>(null);
  const [accountLocationWarning, setAccountLocationWarning] = useState('');
  const [gpsWarning, setGpsWarning] = useState('');
  const [gpsPermission, setGpsPermission] = useState<'unknown' | 'granted' | 'prompt' | 'denied'>('unknown');
  const [gpsErrorCode, setGpsErrorCode] = useState<number | null>(null);
  const [gpsTrackingSuppressed, setGpsTrackingSuppressed] = useState(false);
  const [gpsWatchEpoch, setGpsWatchEpoch] = useState(0);
  const [gpsConsentOpen, setGpsConsentOpen] = useState(false);
  const [gpsConsentBusy, setGpsConsentBusy] = useState(false);
  const [gpsConsentErrorCode, setGpsConsentErrorCode] = useState<number | null>(null);
  const [gpsHelpOpen, setGpsHelpOpen] = useState(false);
  const [gpsHelpMessage, setGpsHelpMessage] = useState('');
  const [gpsActionBusy, setGpsActionBusy] = useState(false);
  const [section, setSection] = useState<'inicio' | 'disponibles' | 'historial' | 'cuenta'>('inicio');
  const [availableBusy, setAvailableBusy] = useState(false);
  const [driverProfile, setDriverProfile] = useState<{ name: string; lastName?: string | null; phone?: string } | null>(null);
  const [online, setOnline] = useState(true);
  const [backExitHint, setBackExitHint] = useState(false);
  const backExitTimer = useRef<number | null>(null);
  const available = useAvailableDeliveries({
    enabled: accountMode && (section === 'inicio' || section === 'disponibles'),
    onBusyChange: setAvailableBusy,
    onClaimed: (id) => { claimedToOpen.current = id; setSection('inicio'); void accountController.current?.refresh(); },
  });
  
  const [isMounted, setIsMounted] = useState(false);
  const [deliveries, setDeliveries] = useState<ScannedDelivery[]>([]);
  const deliveriesRef = useRef<ScannedDelivery[]>([]);
  useEffect(() => {
    deliveriesRef.current = deliveries;
  }, [deliveries]);
  const [selectedToken, setSelectedToken] = useState<string | null>(null);
  useEffect(() => { if (!selectedToken) setShowOrderContents(false); }, [selectedToken]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    setReleaseEnabled(false);
    if (!accountMode || loading || error) return;
    let cancelled = false;
    const session = readDriverSession(localStorage);
    if (session) void driverReleaseCapability(session).then(enabled => {
      if (!cancelled && readDriverSession(localStorage)?.token === session.token) setReleaseEnabled(enabled);
    }).catch(() => { if (!cancelled) setReleaseEnabled(false); });
    return () => { cancelled = true; };
  }, [accountMode, loading, error]);
  useEffect(() => {
    if (!accountMode || loading || error) {
      setTodayCount(null);
      return;
    }
    let cancelled = false;
    setTodayCount(null);
    const session = readDriverSession(localStorage);
    if (session) void getDriverDeliveryCountToday(session).then(count => {
      if (!cancelled && readDriverSession(localStorage)?.token === session.token) setTodayCount(count);
    }).catch(() => { if (!cancelled) setTodayCount(null); });
    return () => { cancelled = true; };
  }, [accountMode, loading, error]);
  const [verifiedTokens, setVerifiedTokens] = useState<string[]>([]);
  useEffect(() => {
    const offline = () => setVerifiedTokens([]);
    window.addEventListener('offline', offline);
    return () => window.removeEventListener('offline', offline);
  }, []);
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [llegueError, setLlegueError] = useState('');
  const [reviewPickupToken, setReviewPickupToken] = useState<string | null>(null);
  const [confirmedPickupToken, setConfirmedPickupToken] = useState<string | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [modalOpenedFromDashboard, setModalOpenedFromDashboard] = useState(false);
  // Reloj para evaluar la frescura de la posición GPS.
  const [deliveryClock, setDeliveryClock] = useState<number>(() => Date.now());
  // Repartidor de apoyo: tokens cuyo repartidor YA llegó al restaurante origen y
  // está esperando que confirme la entrega (PIN si se solicitó / efectivo).
  const [waitingHandoverTokens, setWaitingHandoverTokens] = useState<string[]>([]);
  // Posición GPS actual del repartidor (para el mapa de navegación en la app).
  const [driverPos, setDriverPos] = useState<{ lat: number; lng: number } | null>(null);
  const [driverPositionAt, setDriverPositionAt] = useState<number | null>(null);
  // Navegación turn-by-turn in-app: destino 'pickup' (restaurante) o 'delivery' (domicilio).
  const [navOpenFor, setNavOpenFor] = useState<'pickup' | 'delivery' | null>(null);
  // Mapa embebido (abajo en la card de domicilio): por defecto NO se carga para
  // ahorrar datos móviles; el repartidor lo activa con un toque y se recuerda.
  const [mapEnabled, setMapEnabled] = useState<boolean>(false);

  useEffect(() => {
    try {
      if (localStorage.getItem('sadel:driverMapOn') === '1') setMapEnabled(true);
    } catch {
      /* almacenamiento no disponible */
    }
  }, []);
  const toggleMap = () => {
    setMapEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sadel:driverMapOn', next ? '1' : '0');
      } catch {
        /* sin almacenamiento */
      }
      return next;
    });
  };

  // Modal "Agregar entrega": escáner QR o pegar enlace
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState<'choose' | 'qr' | 'link'>('choose');
  const [linkInput, setLinkInput] = useState('');
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanGate = useRef(new DriverQrScanGate());
  const [scanRetry, setScanRetry] = useState(false);
  const addModalVersion = useRef(0);
  // Ref espejo del estado del modal para que los timers del escáner puedan
  // comprobar si el modal sigue abierto antes de encender la cámara.
  const addModalOpenRef = useRef(false);
  const addModeRef = useRef<'choose' | 'qr' | 'link'>('choose');
  const addModalRef = useRef<HTMLDivElement>(null);
  const addTriggerRef = useRef<HTMLElement | null>(null);
  const scannerContainerId = 'sadel-qr-reader';

  useEffect(() => {
    if (!showAddModal) return;
    addModalRef.current?.querySelector<HTMLElement>('button')?.focus();
    return () => { addTriggerRef.current?.focus(); };
  }, [showAddModal]);

  // Ruta inteligente: orden optimizado de tokens activos (null = orden actual/ninguno)
  const [routeOrder, setRouteOrder] = useState<string[] | null>(null);

  // Métricas del turno: reloj en vivo y distancia recorrida acumulada (GPS).
  const [shiftNow, setShiftNow] = useState(() => Date.now());
  const [kmDriven, setKmDriven] = useState(0);
  const lastGpsPosRef = useRef<{ lat: number; lng: number } | null>(null);

  // Tick del reloj: refresca el tiempo de jornada cada 30s.
  useEffect(() => {
    const id = setInterval(() => setShiftNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  // Tick del reloj de espera sin contacto (cada segundo para cuenta regresiva en vivo).
  useEffect(() => {
    const id = setInterval(() => setDeliveryClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Acumular kilómetros recorridos con cada actualización de GPS.
  useEffect(() => {
    if (!driverPos) return;
    const prev = lastGpsPosRef.current;
    if (prev) {
      const d = haversineKm(prev.lat, prev.lng, driverPos.lat, driverPos.lng);
      if (d > 0.01) {
        setKmDriven((k) => k + d);
      }
    }
    lastGpsPosRef.current = driverPos;
  }, [driverPos]);

  // Dark mode automático por preferencia del sistema
  const [darkMode, setDarkMode] = useState(false);
  
  useEffect(() => {
    setIsMounted(true);
    // Limpieza del escáner al desmontar la página.
    return () => {
      const sc = scannerRef.current;
      if (sc) {
        scannerRef.current = null;
        try { void sc.stop().catch(() => {}); } catch (e) { /* sin cámara */ }
      }
    };
  }, []);

  const apiBase = '/api';

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // Estado del permiso de geolocalización sin disparar el diálogo nativo.
  useEffect(() => {
    if (typeof window === 'undefined' || !navigator.permissions?.query) return;
    let cancelled = false;
    let permissionStatus: PermissionStatus | null = null;
    const applyPermission = (state: PermissionState) => {
      if (cancelled) return;
      setGpsPermission(state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt');
    };
    const handlePermissionChange = () => {
      if (permissionStatus) applyPermission(permissionStatus.state);
    };
    let query: Promise<PermissionStatus>;
    try {
      query = navigator.permissions.query({ name: 'geolocation' as PermissionName });
    } catch {
      return;
    }
    void query.then(status => {
      if (cancelled) return;
      permissionStatus = status;
      applyPermission(status.state);
      status.addEventListener('change', handlePermissionChange);
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (permissionStatus) permissionStatus.removeEventListener('change', handlePermissionChange);
    };
  }, []);

  useEffect(() => {
    if (!accountMode) return;
    let cancelled = false;
    const session = readDriverSession(localStorage);
    if (!session) return;
    void getDriverProfile(session).then(profile => {
      if (!cancelled && readDriverSession(localStorage)) setDriverProfile(profile.user);
    }).catch(() => { if (!cancelled) setDriverProfile(null); });
    return () => { cancelled = true; };
  }, [accountMode]);

  useEffect(() => {
    if (!accountMode) return;
    const dashboard = new DriverAccountDashboard(localStorage, (state: AccountDashboardState) => {
      setAccountBusy(state.actionBusy || state.claiming);
      setReleasableVersions(state.status === 'ready' ? Object.fromEntries(state.deliveries.filter(order => !!order.claimVersion && ['PREPARING', 'READY'].includes(order.status)).map(order => [order.id, order.claimVersion!])) : {});
      setAccountLocationWarning(state.locationMessage || '');
      setLoading(state.status === 'loading' || state.status === 'unauthorized');
      if (state.status === 'error' || state.status === 'unauthorized') {
        claimedToOpen.current = null;
        setClaimConfirmation(false);
        if (state.status === 'unauthorized') setPin('');
        setDeliveries([]);
        setVerifiedTokens([]);
        setError(state.message);
        setAddError(state.message);
        setSelectedToken(null);
        return;
      }
      if (state.status === 'ready') {
        const list: ScannedDelivery[] = state.deliveries.map(order => {
          const address = order.deliveryAddress;
          const data = {
            ...order,
            isOwnDelivery: true,
            isSupportDelivery: false,
            deliveryAddress: {
              ...address,
              street: typeof address?.street === 'string' ? address.street : 'Dirección no disponible',
              number: typeof address?.number === 'string' ? address.number : '',
              neighborhood: typeof address?.neighborhood === 'string' ? address.neighborhood : '',
              city: typeof address?.city === 'string' ? address.city : '',
              state: typeof address?.state === 'string' ? address.state : '',
              zipCode: typeof address?.zipCode === 'string' ? address.zipCode : '',
              country: typeof address?.country === 'string' ? address.country : '',
              latitude: typeof address?.latitude === 'number' ? address.latitude : NaN,
              longitude: typeof address?.longitude === 'number' ? address.longitude : NaN,
            },
            customer: { ...order.customer, phone: order.customer.phone || '' },
            restaurant: { ...order.restaurant, phone: order.restaurant.phone || '' },
          } as unknown as DeliveryTicketData;
          return { token: order.id, data, arrived: !!order.driverArrivedAtCustomer,
            pickedUp: order.status === 'IN_TRANSIT', delivered: false, scannedAt: 0 };
        });
        setDeliveries(list);
        setVerifiedTokens(list.map(item => item.token));
        setError(state.message);
        setSelectedToken(previous => previous && !list.some(item => item.token === previous) ? null : previous);
        if (claimedToOpen.current) {
          const id = claimedToOpen.current;
          claimedToOpen.current = null;
          if (list.some(item => item.token === id)) {
            setSelectedToken(id);
            setClaimConfirmation(true);
          } else {
            setSection('inicio');
            setError('La asignación cambió o ya no está disponible. Actualiza tus entregas antes de continuar.');
          }
        }
      }
      if (state.claiming) setAddError('');
      else if (state.message && state.status === 'ready') setAddError(state.message);
    }, () => router.replace('/reparto/acceso'));
    accountController.current = dashboard;
    let refreshing = false;
    const refreshVisible = () => {
      if (document.visibilityState !== 'visible' || refreshing) return;
      refreshing = true;
      void dashboard.refresh({ background: true, onNewAssignments: count => {
        setAssignmentNotice({ count });
        try { void new Audio('/sounds/notifica-v2.mp3').play().catch(() => {}); } catch { /* El navegador puede bloquear el audio. */ }
      } }).finally(() => { refreshing = false; });
    };
    const timer = window.setInterval(refreshVisible, 10000);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('focus', refreshVisible);
    window.addEventListener('online', refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('focus', refreshVisible);
      window.removeEventListener('online', refreshVisible);
      accountController.current = null;
      dashboard.dispose();
    };
  }, [accountMode, router]);

  const triggerHaptic = (pattern: number[]) => {
    if (typeof window !== 'undefined' && window.navigator && window.navigator.vibrate) {
      window.navigator.vibrate(pattern);
    }
  };

  // Use the same persisted preference as the customer experience.
  useEffect(() => {
    const apply = () => setDarkMode(document.documentElement.classList.contains('dark'));
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  // Cargar tickets de localStorage y sincronizar el token actual de la URL
  const loadAndSyncTicket = async () => {
    try {
      setLoading(true);
      setError('');
      if (accountMode) {
        await accountController.current?.refresh();
        return;
      }
      
      let currentList: ScannedDelivery[] = [];
      if (typeof window !== 'undefined') {
        const stored = localStorage.getItem('sadel_scanned_deliveries');
        if (stored) {
          try {
            const parsed: unknown = JSON.parse(stored);
            if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item.token !== 'string' || !item.data)) throw new Error();
            currentList = parsed as ScannedDelivery[];
          } catch (e) {
            setError('No se pudieron leer las entregas guardadas. No se modificó el almacenamiento.');
            return;
          }
        }
      }

      setDeliveries(currentList);
      let fetchedTicket: DeliveryTicketData | null = null;
      let fetchErrMessage = '';
      let invalidToken = false;

      if (token) {
        try {
          const url = `${apiBase}/public/delivery-ticket/${encodeURIComponent(token)}`;
          const fetchTicket = () => {
            const controller = new AbortController();
            const timeout = window.setTimeout(() => controller.abort(), 8000);
            return fetch(url, { cache: 'no-store', signal: controller.signal })
              .finally(() => window.clearTimeout(timeout));
          };
          let response = await fetchTicket().catch(() => null);
          if (!response || response.status >= 500) {
            await new Promise(resolve => setTimeout(resolve, 750));
            response = await fetchTicket();
          }
          const data = await response.json().catch(() => null);

          if (response.ok && data?.success && data.data) {
            fetchedTicket = data.data as DeliveryTicketData;
          } else {
            invalidToken = (response.status === 404 || response.status === 410) && data?.success === false;
            fetchErrMessage = invalidToken
              ? data.error?.message || 'Este enlace de reparto ya no está activo.'
              : 'No pudimos consultar el reparto en este momento. Intenta de nuevo.';
          }
        } catch {
          fetchErrMessage = 'No pudimos conectar con el servicio de reparto. Intenta de nuevo.';
        }
      }

      if (fetchedTicket && token) {
        const latest = localStorage.getItem('sadel_scanned_deliveries');
        if (latest) {
          const parsed: unknown = JSON.parse(latest);
          if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item.token !== 'string' || !item.data)) throw new Error();
          currentList = parsed as ScannedDelivery[];
        } else {
          currentList = [];
        }
        const existingIndex = currentList.findIndex(item => item.token === token);
        const targetIndex = existingIndex;

        const isArrived = typeof window !== 'undefined' 
          ? localStorage.getItem(`sadel_arrived_${token}`) === 'true' ||
            (targetIndex >= 0 && currentList[targetIndex].arrived)
          : false;

        const isPickedUp = typeof window !== 'undefined' 
          ? localStorage.getItem(`sadel_pickedup_${token}`) === 'true' ||
            (targetIndex >= 0 && currentList[targetIndex].pickedUp)
          : false;

        const isDelivered = fetchedTicket.status === 'DELIVERED';

        const updatedDelivery: ScannedDelivery = {
          token,
          data: fetchedTicket,
          arrived: isArrived,
          pickedUp: isPickedUp,
          delivered: isDelivered,
          scannedAt: targetIndex >= 0 ? currentList[targetIndex].scannedAt : Date.now(),
          deliveredAt: isDelivered 
            ? (targetIndex >= 0 ? (currentList[targetIndex].deliveredAt || Date.now()) : Date.now())
            : undefined,
        };

        if (targetIndex >= 0) {
          currentList[targetIndex] = updatedDelivery;
        } else {
          currentList.push(updatedDelivery);
        }

        if (typeof window !== 'undefined') {
          localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(currentList));
        }
        setVerifiedTokens(prev => prev.includes(token) ? prev : [...prev, token]);
      } else if (fetchErrMessage) {
        if (token) setVerifiedTokens(prev => prev.filter(t => t !== token));
        setError(fetchErrMessage);
      }

      setDeliveries(currentList);

      // LANDING SIEMPRE EN EL DASHBOARD: la vista de detalle solo se abre al
      // tocar una tarjeta. Única excepción: apoyo a red cuyo restaurante origen
      // aún no confirma la entrega (debe ver la espera de inmediato al escanear).
      const waitingHandoverForToken =
        typeof window !== 'undefined' &&
        localStorage.getItem(`sadel_pickupwaiting_${token || ''}`) === 'true';
      if (token && fetchedTicket && (waitingHandoverForToken || fetchedTicket.isOwnDelivery)) {
        setSelectedToken(token);
      } else {
        setSelectedToken(null);
      }

    } catch {
      setError('No se pudieron cargar o guardar las entregas. Revisa la conexión y el almacenamiento.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAndSyncTicket();
  }, [token, accountMode]);

  // Sincronización entre pestañas: si otra pestaña agrega/entrega/elimina un
  // pedido, esta pestaña actualiza su lista al instante (storage event).
  useEffect(() => {
    if (typeof window === 'undefined' || accountMode) return;

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'sadel_scanned_deliveries') {
        try {
          const stored = e.newValue;
          let parsed: ScannedDelivery[] = [];
          if (stored) {
            const value: unknown = JSON.parse(stored);
            if (!Array.isArray(value) || value.some(item => !item || typeof item.token !== 'string' || !item.data)) return;
            parsed = value as ScannedDelivery[];
          }
          setVerifiedTokens([]);
          setDeliveries(parsed);
        } catch (err) {
          // JSON inválido desde otra pestaña: ignorar
        }
      } else if (e.key && e.key.startsWith('sadel_arrived_')) {
        const tok = e.key.replace('sadel_arrived_', '');
        if (e.newValue === 'true') {
          setDeliveries(prev => {
            const newList = prev.map(item =>
              item.token === tok ? { ...item, arrived: true } : item
            );
            return newList;
          });
        }
      } else if (e.key && e.key.startsWith('sadel_pickedup_')) {
        const tok = e.key.replace('sadel_pickedup_', '');
        if (e.newValue === 'true') {
          setDeliveries(prev => {
            const newList = prev.map(item =>
              item.token === tok ? { ...item, pickedUp: true } : item
            );
            return newList;
          });
        }
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [accountMode]);

  // Una respuesta fallida no demuestra que la entrega haya terminado.
  useEffect(() => {
    if (typeof window === 'undefined' || accountMode) return;

    let cancelled = false;
    const syncDeliveries = async () => {
      const activeDeliveries = deliveriesRef.current.filter(d => !d.delivered);
      if (activeDeliveries.length === 0) return;

      for (const delivery of activeDeliveries) {
        try {
          const response = await fetch(`${apiBase}/public/delivery-ticket/${encodeURIComponent(delivery.token)}`, { cache: 'no-store' });
          const data = await response.json();
          if (cancelled) return;
          if (response.ok && data?.success && data.data) {
            const ticketData = data.data as DeliveryTicketData;
            setVerifiedTokens(prev => prev.includes(delivery.token) ? prev : [...prev, delivery.token]);
            setDeliveries(prev => {
              if (!prev.some(item => item.token === delivery.token)) return prev;
              const wasDelivered = prev.find(item => item.token === delivery.token)?.delivered ?? false;
              const isNowDelivered = ticketData.status === 'DELIVERED';
              const newList = prev.map(item => {
                if (item.token === delivery.token) {
                  return {
                    ...item,
                    data: ticketData,
                    delivered: isNowDelivered,
                    deliveredAt: isNowDelivered 
                      ? (wasDelivered ? (item.deliveredAt || Date.now()) : Date.now())
                      : undefined,
                  };
                }
                return item;
              });
              try {
                const stored = localStorage.getItem('sadel_scanned_deliveries');
                const saved: unknown = stored ? JSON.parse(stored) : null;
                if (Array.isArray(saved)) {
                  const updated = newList.find(item => item.token === delivery.token);
                  if (updated && saved.some(item => item?.token === delivery.token)) {
                    localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(saved.map(item => item?.token === delivery.token ? updated : item)));
                  }
                }
              } catch {
                setError('No se pudo guardar la actualización de entregas.');
              }
              return newList;
            });
          } else {
            setVerifiedTokens(prev => prev.filter(t => t !== delivery.token));
          }
        } catch {
          if (!cancelled) setVerifiedTokens(prev => prev.filter(t => t !== delivery.token));
        }
      }
    };

    void syncDeliveries();
    const id = setInterval(syncDeliveries, 30000);
    return () => { cancelled = true; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBase, token, accountMode, deliveries.length]);

  // Polling del repartidor de apoyo: mientras espera la confirmación del
  // restaurante origen (PIN/efectivo), consulta el estado del pedido. Cuando el
  // restaurante confirma la entrega, la entrega inicia y se libera la espera.
  useEffect(() => {
    if (accountMode) return;
    if (!selectedToken) return;
    if (!isWaitingHandover(selectedToken)) return;

    const poll = async () => {
      try {
        const response = await fetch(`${apiBase}/public/delivery-ticket/${selectedToken}`);
        const data = await response.json();
        if (response.ok && data.success) {
          const ticketData = data.data as DeliveryTicketData;
          const started = ['PICKED_UP', 'IN_TRANSIT', 'DELIVERED'].includes(ticketData.status);
          setDeliveries(prev => {
            const newList = prev.map(item =>
              item.token === selectedToken
                ? { ...item, data: ticketData, pickedUp: item.pickedUp || started }
                : item
            );
            if (typeof window !== 'undefined') {
              localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(newList));
            }
            return newList;
          });
          if (started || ticketData.status !== 'READY') {
            setWaitingHandoverTokens(prev => prev.filter(x => x !== selectedToken));
            if (typeof window !== 'undefined') {
              localStorage.removeItem(`sadel_pickupwaiting_${selectedToken}`);
            }
          }
        }
        } catch { /* Se conserva el estado guardado. */ }
    };

    void poll();
    // Guard de visibilidad: pausa el polling cuando la pestaña está oculta
    // (ahorra datos) y lo retoma al volver a primer plano.
    let interval: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (interval) return;
      interval = setInterval(poll, 4000);
    };
    const stopPolling = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        startPolling();
      } else {
        stopPolling();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    startPolling();
    return () => {
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedToken, waitingHandoverTokens.length, apiBase, accountMode]);

  // Tokens de entregas en ruta (PICKED_UP/IN_TRANSIT): el repartidor propio/apoyo
  // comparte su GPS con el cliente real de SaDeL para el seguimiento en vivo.
  const activeTrackingTokens = deliveries
    .filter((d) => !d.delivered && (accountMode
      ? driverAccountPhase(d.data.status) === 'transit'
      : ['PICKED_UP', 'IN_TRANSIT'].includes(d.data.status)))
    .map((d) => d.token)
    .join(',');

  useEffect(() => {
    if (!activeTrackingTokens) {
      setGpsTrackingSuppressed(false);
      setGpsErrorCode(null);
      if (accountMode) setGpsWarning('');
    }
  }, [activeTrackingTokens, accountMode]);

  // En la APK nativa mantenemos la pantalla encendida mientras hay una entrega
  // en ruta con GPS activo: si el WebView se pausa, se pierde el seguimiento.
  useEffect(() => {
    if (!activeTrackingTokens || gpsTrackingSuppressed) {
      nativeAllowSleep();
      return;
    }
    nativeKeepAwake();
    return () => { nativeAllowSleep(); };
  }, [activeTrackingTokens, gpsTrackingSuppressed]);

  useEffect(() => {
    if (!activeTrackingTokens || gpsTrackingSuppressed) {
      if (!activeTrackingTokens && accountMode) setGpsWarning('');
      return;
    }
    if (typeof window === 'undefined') return;
    if (!navigator.geolocation) {
      if (accountMode) setGpsWarning('La ubicación GPS no está disponible en este navegador o dispositivo.');
      return;
    }

    const tokens = activeTrackingTokens.split(',');
    let watchId: number | null = null;
    const lastSent = new Map<string, { lat: number; lng: number; at: number }>();
    const lastAttempt = new Map<string, number>();
    const pending = new Set<string>();

    const postLocation = (tokenToPost: string, lat: number, lng: number) => {
      pending.add(tokenToPost);
      lastAttempt.set(tokenToPost, Date.now());
      if (accountMode) {
        void accountController.current?.sendLocation(tokenToPost, [lat, lng]).then(ok => {
          if (ok) lastSent.set(tokenToPost, { lat, lng, at: Date.now() });
        }).finally(() => pending.delete(tokenToPost));
        return;
      }
      fetch(`${apiBase}/public/delivery-ticket/${tokenToPost}/ubicacion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coords: [lat, lng] }),
      }).then((response) => {
        if (response.ok) lastSent.set(tokenToPost, { lat, lng, at: Date.now() });
      }).catch(() => {}).finally(() => pending.delete(tokenToPost));
    };

    const onPositionSuccess = (position: GeolocationPosition) => {
      if (document.visibilityState === 'hidden') return;
      if (accountMode) setGpsWarning('');
      setGpsErrorCode(null);
      setGpsPermission('granted');
      const lat = parseFloat(position.coords.latitude.toFixed(6));
      const lng = parseFloat(position.coords.longitude.toFixed(6));
      const now = Date.now();
      setDriverPos({ lat, lng });
      setDriverPositionAt(position.timestamp);
      for (const t of tokens) {
        const sent = lastSent.get(t);
        if (pending.has(t) || now - (lastAttempt.get(t) || 0) < 10000) continue;
        const moved = !sent || Math.abs(lat - sent.lat) > 0.0002 || Math.abs(lng - sent.lng) > 0.0002;
        if (moved || (sent && now - sent.at >= 60000)) postLocation(t, lat, lng);
      }
    };

    const start = () => {
      if (watchId !== null) return;
      watchId = navigator.geolocation.watchPosition(onPositionSuccess, (error) => {
        setGpsErrorCode(error.code);
        if (error.code === 1) setGpsPermission('denied');
        if (accountMode) setGpsWarning(driverLocationErrorMessage(error.code));
      }, {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 10000,
      });
    };
    const stop = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        start();
      } else {
        stop();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    start();
    return () => {
      stop();
      // Al dejar de rastrear, olvidamos la última posición para que al retomar
      // el tracking no se cuente una distancia falsa desde un punto lejano.
      lastGpsPosRef.current = null;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrackingTokens, apiBase, accountMode, gpsTrackingSuppressed, gpsWatchEpoch]);

  const activeDelivery = deliveries.find(d => d.token === selectedToken);
  const currentTicket = activeDelivery ? activeDelivery.data : null;
  const currentArrived = activeDelivery ? activeDelivery.arrived : false;
  const currentPickedUp = activeDelivery ? activeDelivery.pickedUp : false;
  const currentDelivered = activeDelivery ? activeDelivery.delivered : false;
  const gpsActive = Boolean(driverPos && driverPositionAt !== null && deliveryClock - driverPositionAt <= 120000 && driverPositionAt <= deliveryClock + 10000);
  const hasActiveTracking = Boolean(activeTrackingTokens);
  let gpsUiState: 'active' | 'standby' | 'denied' | 'unavailable' | 'timeout' | 'suppressed' | 'pending' | 'locating';
  if (hasActiveTracking && gpsActive && !gpsTrackingSuppressed) gpsUiState = 'active';
  else if (gpsPermission === 'denied' || gpsErrorCode === 1) gpsUiState = 'denied';
  else if (gpsErrorCode === 2) gpsUiState = 'unavailable';
  else if (gpsErrorCode === 3) gpsUiState = 'timeout';
  else if (hasActiveTracking && gpsTrackingSuppressed) gpsUiState = 'suppressed';
  else if (!hasActiveTracking) gpsUiState = 'standby';
  else if (gpsPermission === 'prompt') gpsUiState = 'pending';
  else gpsUiState = 'locating';
  const gpsUi = {
    active: { label: 'Activo', description: 'Compartiendo ubicación durante la entrega.' },
    standby: { label: 'En espera', description: 'Se activa al iniciar una entrega.' },
    denied: { label: 'Permiso denegado', description: 'Permite la ubicación para compartir tu posición durante la entrega.' },
    unavailable: { label: 'GPS desactivado', description: 'Activa la ubicación del dispositivo y vuelve a intentar.' },
    timeout: { label: 'Sin señal GPS', description: 'Espera a tener mejor señal e intenta de nuevo.' },
    suppressed: { label: 'Ubicación desactivada', description: 'Actívala para compartir tu posición durante la entrega.' },
    pending: { label: 'Permiso pendiente', description: 'Autoriza la ubicación para compartir tu posición.' },
    locating: { label: 'Buscando señal', description: 'Obteniendo tu ubicación para compartirla durante la entrega.' },
  }[gpsUiState];
  const gpsActionLabel = gpsUiState === 'denied'
    ? 'Cómo activarlo'
    : gpsUiState === 'pending' || gpsUiState === 'suppressed'
      ? 'Activar ubicación'
      : gpsUiState === 'unavailable' || gpsUiState === 'timeout' || gpsUiState === 'locating'
        ? 'Reintentar'
        : null;
  const driverDisplayName = [driverProfile?.name, driverProfile?.lastName].filter(Boolean).join(' ').trim() || 'Repartidor';

  // Repartidor de apoyo esperando que el restaurante origen confirme la entrega
  const isWaitingHandover = (tok: string) =>
    !accountMode && (waitingHandoverTokens.includes(tok) ||
    (typeof window !== 'undefined' && localStorage.getItem(`sadel_pickupwaiting_${tok}`) === 'true'));

  // La entrega de apoyo se considera "iniciada" una vez el restaurante confirmó
  const currentSupportStarted = currentTicket
    ? ['PICKED_UP', 'IN_TRANSIT', 'DELIVERED'].includes(currentTicket.status)
    : false;

  // Notificar llegada genérico para un token
  const handleLlegueForToken = async (targetToken: string) => {
    if (accountMode) {
      await accountController.current?.act(targetToken, { action: 'arrive' });
      return;
    }
    const deliv = deliveries.find(d => d.token === targetToken);
    if (!deliv || deliv.arrived || notifying) return;

    try {
      setNotifying(true);
      setLlegueError('');
      triggerHaptic([40, 60, 40]);

      const response = await fetch(`${apiBase}/public/delivery-ticket/${targetToken}/llegue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error?.message || 'Error al notificar la llegada al cliente.');
      }

      setDeliveries(prev => {
        const newList = prev.map(item => {
          if (item.token === targetToken) {
            return { ...item, arrived: true };
          }
          return item;
        });
        if (typeof window !== 'undefined') {
          localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(newList));
          localStorage.setItem(`sadel_arrived_${targetToken}`, 'true');
          localStorage.setItem(`sadel_arrivedat_${targetToken}`, String(Date.now()));
        }
        return newList;
      });

      triggerHaptic([100, 50, 150]);
    } catch (err: any) {
      setLlegueError(err.message || 'No se pudo enviar la notificación de llegada.');
      triggerHaptic([300, 100]);
    } finally {
      setNotifying(false);
    }
  };

  // Notificar llegada desde vista detalle
  const handleLlegue = async () => {
    if (!selectedToken) return;
    await handleLlegueForToken(selectedToken);
  };

  // Confirmar recogida en el restaurante origen (solo pedidos de apoyo a red)
  const handleLlegueRestauranteForToken = async (targetToken: string) => {
    if (accountMode) {
      await accountController.current?.act(targetToken, { action: 'start' });
      return;
    }
    if (notifying) return;
    if (isWaitingHandover(targetToken)) return;

    try {
      setNotifying(true);
      triggerHaptic([40, 60, 40]);

      const response = await fetch(`${apiBase}/public/delivery-ticket/${targetToken}/llegue-restaurante`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error?.message || 'Error al confirmar la recogida.');
      }

      // La llegada se notificó y el restaurante debe confirmar la entrega
      // (PIN si se solicitó / efectivo). La entrega iniciará cuando confirme.
      if (data.data && data.data.needsHandover) {
        setWaitingHandoverTokens((prev) =>
          prev.includes(targetToken) ? prev : [...prev, targetToken]
        );
        if (typeof window !== 'undefined') {
          localStorage.setItem(`sadel_pickupwaiting_${targetToken}`, 'true');
        }
      } else {
        setDeliveries(prev => {
          const newList = prev.map(item => {
            if (item.token === targetToken) {
              return { ...item, pickedUp: true, data: { ...item.data, status: 'IN_TRANSIT' } };
            }
            return item;
          });
          if (typeof window !== 'undefined') {
            localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(newList));
            localStorage.setItem(`sadel_pickedup_${targetToken}`, 'true');
          }
          return newList;
        });
      }

      triggerHaptic([100, 50, 150]);
    } catch (err: any) {
      setLlegueError(err.message || 'No se pudo confirmar la recogida del pedido.');
      triggerHaptic([300, 100]);
    } finally {
      setNotifying(false);
    }
  };

  const handleLlegueRestaurante = async () => {
    if (!selectedToken) return;
    await handleLlegueRestauranteForToken(selectedToken);
  };

  const requestLocationAccess = (): Promise<{ ok: boolean; code?: number }> => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      setGpsErrorCode(2);
      setGpsWarning('La ubicación GPS no está disponible en este navegador o dispositivo.');
      return Promise.resolve({ ok: false, code: 2 });
    }
    return new Promise(resolve => {
      navigator.geolocation.getCurrentPosition(
        position => {
          const lat = parseFloat(position.coords.latitude.toFixed(6));
          const lng = parseFloat(position.coords.longitude.toFixed(6));
          setDriverPos({ lat, lng });
          setDriverPositionAt(position.timestamp);
          setGpsErrorCode(null);
          setGpsWarning('');
          setGpsPermission('granted');
          setGpsTrackingSuppressed(false);
          setGpsWatchEpoch(value => value + 1);
          resolve({ ok: true });
        },
        error => {
          setGpsErrorCode(error.code);
          setGpsWarning(driverLocationErrorMessage(error.code));
          if (error.code === 1) setGpsPermission('denied');
          resolve({ ok: false, code: error.code });
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
      );
    });
  };

  const openGpsConsent = () => {
    if (notifying) return;
    triggerHaptic([20]);
    setGpsConsentErrorCode(null);
    setGpsConsentOpen(true);
  };

  const handleAllowLocationAndStart = async () => {
    if (gpsConsentBusy || notifying) return;
    triggerHaptic([20]);
    setGpsConsentBusy(true);
    setGpsConsentErrorCode(null);
    const result = await requestLocationAccess();
    setGpsConsentBusy(false);
    if (result.ok) {
      setGpsConsentOpen(false);
      await handleLlegueRestaurante();
    } else {
      setGpsConsentErrorCode(result.code ?? 3);
    }
  };

  const startDeliveryWithoutLocation = () => {
    if (gpsConsentBusy || notifying) return;
    triggerHaptic([20]);
    setGpsTrackingSuppressed(true);
    setGpsConsentOpen(false);
    setGpsConsentErrorCode(null);
    void handleLlegueRestaurante();
  };

  const activateLocationFromAccount = async () => {
    if (gpsActionBusy) return;
    triggerHaptic([20]);
    if (gpsPermission === 'denied' || gpsErrorCode === 1) {
      setGpsHelpMessage('');
      setGpsHelpOpen(true);
      return;
    }
    setGpsActionBusy(true);
    const result = await requestLocationAccess();
    setGpsActionBusy(false);
    if (!result.ok && result.code === 1) {
      setGpsHelpMessage('');
      setGpsHelpOpen(true);
    }
  };

  const retryFromHelpModal = async () => {
    if (gpsActionBusy) return;
    setGpsActionBusy(true);
    setGpsHelpMessage('');
    const result = await requestLocationAccess();
    setGpsActionBusy(false);
    if (result.ok) {
      setGpsHelpOpen(false);
    } else {
      setGpsHelpMessage(result.code === 1
        ? 'El permiso sigue bloqueado. Actívalo desde los ajustes del dispositivo o del navegador.'
        : driverLocationErrorMessage(result.code));
    }
  };

  // Mostrar modal de confirmación antes de entregar (desde detalle)
  const handleDeliver = (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic([30]);
    setError('');
    setShowConfirmModal(true);
  };

  // Mostrar modal directamente desde la lista/dashboard
  const handleDeliverDirectly = (targetToken: string) => {
    setPin('');
    setError('');
    setSelectedToken(targetToken);
    setModalOpenedFromDashboard(true);
    triggerHaptic([30]);
    setShowConfirmModal(true);
  };

  // Completar entrega real tras confirmación del modal
  const executeDeliver = async () => {
    if (submitting) return;
    const targetToken = selectedToken;
    if (!targetToken) return;

    // Buscar el ticket correspondiente al token activo
    const targetDelivery = deliveries.find(d => d.token === targetToken);
    if (!targetDelivery) return;
    const ticketData = targetDelivery.data;

    const isCash = ticketData.paymentMethod === 'CASH';
    if (!isCash && (ticketData.isOwnDelivery || ticketData.handoverPin) && !/^\d{4}$/.test(pin)) return;
    if (accountMode) {
      const command = isCash ? { action: 'deliver' as const, cashReceived: true as const } : { action: 'deliver' as const, pin };
      const confirmed = await accountController.current?.act(targetToken, command);
      if (confirmed) {
        setPin('');
        setShowConfirmModal(false);
        setModalOpenedFromDashboard(false);
        setSelectedToken(null);
        setClaimConfirmation(false);
        setReviewPickupToken(null);
        setConfirmedPickupToken(null);
        triggerHaptic([100, 50, 100, 50, 200]);
      }
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      triggerHaptic([40]);

      const response = await fetch(`${apiBase}/public/delivery-ticket/${targetToken}/entregar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isCash ? { cashReceived: true } : { pin }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error?.message || 'Error al completar la entrega.');
      }

      setDeliveries(prev => {
        const newList = prev.map(item => {
          if (item.token === targetToken) {
            return { 
              ...item, 
              delivered: true, 
              deliveredAt: Date.now(),
              data: { ...item.data, status: 'DELIVERED' } 
            };
          }
          return item;
        });
        if (typeof window !== 'undefined') {
          localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(newList));
        }
        return newList;
      });

      setPin('');
      setShowConfirmModal(false);
      setModalOpenedFromDashboard(false);
      triggerHaptic([100, 50, 100, 50, 200]);
    } catch (err: any) {
      setError(err.message || 'No se pudo completar la entrega del pedido.');
      triggerHaptic([300, 100, 300]);
    } finally {
      setSubmitting(false);
    }
  };

  // Eliminar un pedido del listado
  const handleRemoveDelivery = (tokenToRemove: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (accountMode) { setError('No se puede quitar una asignación de cuenta desde este panel.'); return; }
    triggerHaptic([50, 30]);

    setDeliveries(prev => {
      const newList = prev.filter(item => item.token !== tokenToRemove);
      if (typeof window !== 'undefined') {
        localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(newList));
        localStorage.removeItem(`sadel_arrived_${tokenToRemove}`);
      }
      return newList;
    });

    if (selectedToken === tokenToRemove) {
      setSelectedToken(null);
    }

    // Si la ruta optimizada contenía el token eliminado, la descartamos para
    // no dejar referencias huérfanas.
    setRouteOrder(prev => prev ? prev.filter(t => t !== tokenToRemove) : prev);
  };

  // ──────────────────────────
  // MODAL "AGREGAR ENTREGA" (escáner QR / pegar enlace)
  // ──────────────────────────

  // Detener la cámara del escáner de forma segura (no-op si nunca se inició).
  const stopScanner = () => {
    const sc = scannerRef.current;
    if (sc && sc.isScanning) {
      try {
        void sc.stop().then(() => {
          try { sc.clear(); } catch (e) { /* sin cámara activa */ }
        }).catch(() => {});
      } catch (e) {
        // sin cámara activa: ignorar
      }
    } else if (sc) {
      try { sc.clear(); } catch (e) { /* ya limpio */ }
    }
  };

  const openAddModal = () => {
    addTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    addModalVersion.current++;
    triggerHaptic([20]);
    setAddMode('choose');
    addModeRef.current = 'choose';
    setLinkInput('');
    setAddError('');
    setAdding(false);
    scanGate.current.retry();
    setScanRetry(false);
    addModalOpenRef.current = true;
    setShowAddModal(true);
  };

  const closeAddModal = () => {
    addModalVersion.current++;
    triggerHaptic([10]);
    addModalOpenRef.current = false;
    stopScanner();
    setShowAddModal(false);
    setAddError('');
  };

  useEffect(() => () => {
    if (backExitTimer.current) window.clearTimeout(backExitTimer.current);
  }, []);

  // Botón atrás de Android dentro de la APK: cierra modales, vuelve del detalle
  // o de la pestaña actual y, en Inicio, pide doble toque para salir.
  useEffect(() => {
    const handle = setupAndroidBackButton({
      isRoot: () => selectedToken === null && section === 'inicio' && !showAddModal &&
        !showConfirmModal && !gpsConsentOpen && !gpsHelpOpen && !releasePrompt,
      onBack: () => {
        if (showAddModal) { closeAddModal(); return true; }
        if (showOrderContents) { setShowOrderContents(false); return true; }
        if (gpsConsentOpen) {
          if (!gpsConsentBusy) { setGpsConsentOpen(false); setGpsConsentErrorCode(null); }
          return true;
        }
        if (gpsHelpOpen) {
          if (!gpsActionBusy) setGpsHelpOpen(false);
          return true;
        }
        if (releasePrompt) {
          if (!accountBusy) setReleasePrompt(null);
          return true;
        }
        if (showConfirmModal) {
          if (submitting) return true;
          setPin('');
          setShowConfirmModal(false);
          if (modalOpenedFromDashboard) {
            setSelectedToken(null);
            setModalOpenedFromDashboard(false);
          }
          return true;
        }
        if (selectedToken !== null) {
          if (reviewPickupToken) setReviewPickupToken(null);
          if (confirmedPickupToken) setConfirmedPickupToken(null);
          setClaimConfirmation(false);
          setSelectedToken(null);
          return true;
        }
        if (section !== 'inicio') {
          setSection('inicio');
          window.scrollTo({ top: 0 });
          return true;
        }
        return false;
      },
      onFirstBackPress: () => {
        setBackExitHint(true);
        if (backExitTimer.current) window.clearTimeout(backExitTimer.current);
        backExitTimer.current = window.setTimeout(() => setBackExitHint(false), 2000);
      },
    });
    return () => { handle?.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedToken, section, showAddModal, showConfirmModal, showOrderContents, gpsConsentOpen, gpsConsentBusy,
    gpsHelpOpen, gpsActionBusy, releasePrompt, accountBusy, submitting, modalOpenedFromDashboard,
    reviewPickupToken, confirmedPickupToken]);

  // Cerrar el contenido del pedido con Escape desde teclado.
  useEffect(() => {
    if (!showOrderContents) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShowOrderContents(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showOrderContents]);

  // Arrancar el escáner HTML5-QRCode dentro del contenedor del modal.
  // Reutiliza la instancia existente si la hay: crear una nueva sobre el mismo
  // contenedor sin liberar antes la cámara provoca "Camera already in use".
  const startScanner = async () => {
    if (typeof document === 'undefined') return;
    if (!addModalOpenRef.current || addModeRef.current !== 'qr') return;
    const el = document.getElementById(scannerContainerId);
    if (!el) return;

    let scanner = scannerRef.current;
    if (scanner && scanner.isScanning) return; // ya está escaneando
    if (!scanner) {
      // El escáner es pesado: solo se descarga cuando se abre la cámara.
      const { Html5Qrcode } = await import('html5-qrcode');
      if (!addModalOpenRef.current || addModeRef.current !== 'qr') return;
      scanner = new Html5Qrcode(scannerContainerId, { verbose: false });
      scannerRef.current = scanner;
    }

    const config = { fps: 10, qrbox: { width: 220, height: 220 } };
    await scanner
      .start(
        { facingMode: 'environment' },
        config,
        async (decodedText) => {
          // Decodificación exitosa: parsear el token y agregar la entrega.
          // No cerramos el modal aquí: lo cierra addTokenToRoute si tiene éxito,
          // y si hay error (duplicado/expirado) el mensaje se ve dentro del modal.
          const decodedToken = extractTokenFromRaw(decodedText);
          if (!decodedToken || !addModalOpenRef.current || addModeRef.current !== 'qr') return;
          if (!accountMode) {
            await addTokenToRoute(decodedToken, 'scanner');
            return;
          }
          if (!scanGate.current.begin()) return;
          const version = addModalVersion.current;
          let claimed = false;
          try {
            claimed = (await addTokenToRoute(decodedToken, 'scanner')) === true;
          } finally {
            scanGate.current.finish(claimed);
            if (version !== addModalVersion.current) scanGate.current.retry();
            else if (!claimed && addModalOpenRef.current) setScanRetry(true);
          }
        },
        (errorMessage: string) => {
          // Errores de decodificación son normales (sin QR en cuadro): ignorar.
          if (errorMessage && errorMessage.includes('NotFound')) {
            // sin QR detectado: no molestar
          }
        }
      )
      .then(() => {
        if (!addModalOpenRef.current || addModeRef.current !== 'qr') stopScanner();
      })
      .catch(() => {
        if (!addModalOpenRef.current || addModeRef.current !== 'qr') return;
        setAddError(
          'No se pudo acceder a la cámara. Verifica los permisos o pega el enlace manualmente.'
        );
      });
  };

  // Cambiar entre pestañas QR / Link (reinicia el escáner según el modo).
  const switchAddMode = (mode: 'qr' | 'link') => {
    addModeRef.current = mode;
    setAddMode(mode);
    setAddError('');
    if (mode === 'qr') {
      setTimeout(() => {
        if (addModalOpenRef.current && addModeRef.current === 'qr') {
          void startScanner().catch(() => setAddError('No se pudo iniciar la cámara.'));
        }
      }, 100);
    } else {
      stopScanner();
    }
  };

  // Agregar un token (de escáner o link) a la ruta del repartidor.
  const addTokenToRoute = async (rawToken: string, _source: 'scanner' | 'link') => {
    if (accountMode) {
      if (adding || accountBusy) return;
      const version = addModalVersion.current;
      setAdding(true);
      setLinkInput('');
      const claimed = await accountController.current?.claim(rawToken);
      setAdding(false);
      if (claimed && version === addModalVersion.current && addModalOpenRef.current) {
        stopScanner(); setShowAddModal(false); addModalOpenRef.current = false;
      }
      return !!claimed;
    }
    const cleanToken = extractTokenFromRaw(rawToken);
    if (!cleanToken) {
      setAddError('No se pudo reconocer el enlace. Pega la liga completa del QR.');
      return;
    }

    // Fuente de verdad: leemos la lista actual de localStorage para que el dedupe
    // sea robusto ante re-renders pendientes o escaneos rápidos consecutivos.
    let currentList: ScannedDelivery[] = [];
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('sadel_scanned_deliveries');
      if (stored) {
        try {
          const parsed: unknown = JSON.parse(stored);
          if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item.token !== 'string' || !item.data)) throw new Error();
          currentList = parsed as ScannedDelivery[];
        } catch (e) {
          setAddError('No se pudieron leer las entregas guardadas. No se modificó el almacenamiento.');
          return;
        }
      }
    }

    // Dedupe: si el token ya está en la lista (activo o entregado), avisar.
    const alreadyExists = currentList.some((d) => d.token === cleanToken);
    if (alreadyExists) {
      setAddError('Esta entrega ya fue agregada a tu ruta.');
      setAdding(false);
      return;
    }

    try {
      setAdding(true);
      setAddError('');
      const response = await fetch(`${apiBase}/public/delivery-ticket/${cleanToken}`);
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error?.message || 'El enlace ya no está activo o ha expirado.');
      }

      const ticketData = data.data as DeliveryTicketData;

      // La consulta pudo tardar mientras otra pestaña modificaba la ruta.
      const latest = localStorage.getItem('sadel_scanned_deliveries');
      if (latest) {
        const parsed: unknown = JSON.parse(latest);
        if (!Array.isArray(parsed) || parsed.some(item => !item || typeof item.token !== 'string' || !item.data)) {
          setAddError('No se pudieron leer las entregas guardadas. No se modificó el almacenamiento.');
          setAdding(false);
          return;
        }
        currentList = parsed as ScannedDelivery[];
      } else {
        currentList = [];
      }

      // Dedupe por orden: el restaurante puede regenerar el QR y crear un token
      // nuevo para la misma orden. Si ya tenemos esa orderReference, no se agrega
      // (solo avisamos); así no aparecen pedidos duplicados en la ruta.
      const existingRef = currentList.find(
        (d) => d.data.orderReference === ticketData.orderReference
      );
      if (existingRef) {
        setAddError(
          existingRef.token === cleanToken
            ? 'Esta entrega ya fue agregada a tu ruta.'
            : 'Este pedido ya fue agregado con otro código QR.'
        );
        setAdding(false);
        return;
      }

      const isArrived = typeof window !== 'undefined'
        ? localStorage.getItem(`sadel_arrived_${cleanToken}`) === 'true'
        : false;
      const isPickedUp = typeof window !== 'undefined'
        ? localStorage.getItem(`sadel_pickedup_${cleanToken}`) === 'true'
        : false;

      const newDelivery: ScannedDelivery = {
        token: cleanToken,
        data: ticketData,
        arrived: isArrived,
        pickedUp: isPickedUp,
        delivered: ticketData.status === 'DELIVERED',
        scannedAt: Date.now(),
        deliveredAt: ticketData.status === 'DELIVERED' ? Date.now() : undefined,
      };

      const newList = [...currentList, newDelivery];
      setDeliveries(newList);
      if (typeof window !== 'undefined') {
        localStorage.setItem('sadel_scanned_deliveries', JSON.stringify(newList));
      }

      setLinkInput('');
      setAdding(false);
      setShowAddModal(false);
      stopScanner();
      triggerHaptic([50, 40, 50]);
    } catch (err: any) {
      setAddError(err.message || 'No se pudo agregar la entrega.');
      setAdding(false);
    }
  };

  // Agregar desde el campo de texto (link pegado manualmente).
  const handleAddByLink = () => {
    triggerHaptic([20]);
    void addTokenToRoute(linkInput, 'link');
  };

  // ──────────────────────────
  // RUTA INTELIGENTE
  // ──────────────────────────

  // Orden activo de los pedidos según la ruta optimizada (si existe) o el
  // orden natural de la lista (FIFO por hora de escaneo).
  const getActiveOrdered = () => {
    const active = deliveries.filter((d) => !d.delivered);
    if (routeOrder && routeOrder.length > 0) {
      return reorderByTokens(active, routeOrder);
    }
    return active;
  };

  // Optimizar la ruta desde el restaurante de origen (o posición del repartidor).
  const handleOptimizeRoute = () => {
    const active = deliveries.filter((d) => !d.delivered);
    if (active.length < 2) return;

    const origin =
      driverPos ??
      (() => {
        const first = active[0];
        if (first.data.restaurant.latitude && first.data.restaurant.longitude) {
          return { lat: first.data.restaurant.latitude, lng: first.data.restaurant.longitude };
        }
        return null;
      })();
    if (!origin) return;

    const points = active.map((d) => {
      const lat = d.data.deliveryAddress.latitude;
      const lng = d.data.deliveryAddress.longitude;
      return {
        token: d.token,
        lat,
        lng,
        orderTime: orderReferenceToTime(d.data.orderReference) || d.scannedAt,
      };
    });

    const result = optimizeRoute(origin, points);
    setRouteOrder(result.orderedTokens);
    triggerHaptic([50, 30, 80]);
  };

  const handleUndoRoute = () => {
    setRouteOrder(null);
    triggerHaptic([20]);
  };

// Tap en una tarjeta: elegir ese pedido como siguiente parada (lo mueve al
// inicio de la ruta) y abre el detalle. Si aún no hay ruta optimizada, se
// inicializa con el orden actual para que el tap tenga efecto inmediato.
  const handleChooseAsNext = (delivToken: string) => {
    triggerHaptic([20]);
    setSelectedToken(delivToken);
    setRouteOrder(prev => {
      const base =
        prev && prev.length > 0
          ? prev
          : deliveries.filter((d) => !d.delivered).map((d) => d.token);
      const next = base.filter((t) => t !== delivToken);
      next.unshift(delivToken);
      return next;
    });
  };

  const activeCount = deliveries.filter(d => !d.delivered).length;
  const hasUnverifiedDeliveries = deliveries.some(d => !d.delivered && !verifiedTokens.includes(d.token));
  const syncWarning = (
    <>
      {(hasUnverifiedDeliveries || accountLocationWarning) && (
        <p role="status" className="mx-auto max-w-lg px-4 py-3 text-sm font-semibold text-amber-800">
          {accountLocationWarning || 'Hay entregas guardadas cuyo estado no se pudo verificar. Los datos pueden estar desactualizados; comprueba la conexión o solicita un QR vigente al restaurante.'}
        </p>
      )}
    </>
  );

  // ──────────────────────────
  // Clases reutilizables
  // ──────────────────────────
  const bg = darkMode ? 'bg-[#09090b]' : 'bg-white';
  const textPrimary = darkMode ? 'text-zinc-50' : 'text-neutral-900';
  const textSecondary = darkMode ? 'text-zinc-400' : 'text-neutral-500';
  const textTertiary = darkMode ? 'text-zinc-500' : 'text-neutral-400';
  const cardBg = darkMode ? 'bg-[#121214]' : 'bg-white';
  const cardBorder = darkMode ? 'border-zinc-800/60' : 'border-black/5';
  const divider = darkMode ? 'border-zinc-800/60' : 'border-black/5';
  const backExitToast = backExitHint ? (
    <div role="status" className={`pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+4.5rem)] z-[130] -translate-x-1/2 rounded-full border px-4 py-2 text-xs font-bold shadow-lg ${darkMode ? 'border-zinc-700 bg-zinc-900 text-zinc-200' : 'border-black/[0.06] bg-white text-neutral-800'}`}>
      Pulsa de nuevo para salir
    </div>
  ) : null;

  // ──────────────────────────
  // PANTALLA DE CARGA / MONTAJE (EVITA HYDRATION ERRORS)
  // ──────────────────────────
  if (!isMounted || loading) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#f6f6f7] px-4 text-center text-neutral-900 dark:bg-[#09090b] dark:text-zinc-100">
        <img className="wl-logo-on-light h-auto w-36" src={redWordmark.src} alt="WingsLab Reparto" />
        <img className="wl-logo-on-dark h-auto w-36" src={whiteWordmark.src} alt="" />
        <div className="mt-6 h-8 w-8 animate-spin rounded-full border-[3px] border-red-600/20 border-t-red-600 motion-reduce:animate-none" aria-hidden="true" />
        <p className="mt-3 text-xs font-semibold tracking-wide text-neutral-500 dark:text-zinc-400">Preparando tu ruta…</p>
      </div>
    );
  }

  // ──────────────────────────
  // PANTALLA DE ERROR
  // ──────────────────────────
  if (!accountMode && error && deliveries.length === 0) {
    return (
      <div className={`flex min-h-[100dvh] flex-col items-center justify-center px-6 text-center ${darkMode ? 'bg-[#09090b]' : 'bg-[#f6f6f7]'}`}>
        <div className={`flex h-14 w-14 items-center justify-center rounded-2xl ${darkMode ? 'bg-red-950/30 text-red-400' : 'bg-red-50 text-red-600'}`}>
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" className="h-7 w-7" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
          </svg>
        </div>
        <h3 className={`mt-5 text-lg font-black tracking-tight ${textPrimary}`}>Enlace no disponible</h3>
        <p className={`mt-1.5 max-w-[280px] text-sm leading-relaxed ${textSecondary}`}>
          {error}
        </p>
        <button
          type="button"
          onClick={() => { triggerHaptic([30]); void loadAndSyncTicket(); }}
          className="mt-5 min-h-12 rounded-2xl bg-red-700 px-6 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
        >
          Reintentar
        </button>
      </div>
    );
  }

  // ══════════════════════════════════════
  // VISTA 1: DASHBOARD MULTI-PEDIDO
  // ══════════════════════════════════════
  const waitingOnKitchen = Boolean(accountMode && selectedToken && currentTicket && ['preparing', 'waiting'].includes(driverAccountPhase(currentTicket.status)));
  if (selectedToken === null || currentDelivered || waitingOnKitchen) {
    const activeList = getActiveOrdered();
    const completedList = deliveries
      .filter(d => d.delivered)
      .sort((a, b) => {
        const timeA = a.deliveredAt || a.scannedAt || 0;
        const timeB = b.deliveredAt || b.scannedAt || 0;
        return timeB - timeA;
      });

    const totalCashAmount = activeList
      .filter(d => d.data.paymentMethod === 'CASH')
      .reduce((sum, d) => sum + d.data.totalAmount, 0);
    const totalCashCollected = completedList
      .filter(d => d.data.paymentMethod === 'CASH')
      .reduce((sum, d) => sum + d.data.totalAmount, 0);
    // Informativo: suma exacta del total de cada envío YA entregado en el turno.
    // No afecta ganancias ni cobros (ese dinero es del restaurante); algunos
    // restaurantes entregan los envíos a sus propios repartidores.
    const totalDeliveredAmount = completedList
      .reduce((sum, d) => sum + d.data.totalAmount, 0);
    // El "Turno" se ancla al scan más antiguo de las entregas AÚN ACTIVAS
    // (no entregadas). Si todas están entregadas, se toma el scan más reciente
    // como referencia para que el contador no se dispare con jornadas previas.
    const activeScanTimes = activeList
      .map((d) => d.scannedAt || 0)
      .filter((t) => t > 0);
    const firstScan = activeScanTimes.length > 0
      ? Math.min(...activeScanTimes)
      : deliveries.length > 0
        ? Math.max(...deliveries.map((d) => d.scannedAt || 0))
        : shiftNow;
    const shiftMinutes = Math.max(0, Math.floor((shiftNow - firstScan) / 60000));
    const shiftHours = Math.floor(shiftMinutes / 60);
    const shiftMinLeft = shiftMinutes % 60;
    const shiftTimeLabel = shiftHours > 0 ? `${shiftHours}h ${shiftMinLeft}min` : `${shiftMinutes}min`;

    const renderActiveOrderCard = (deliv: ScannedDelivery, index: number) => {
      const isCash = deliv.data.paymentMethod === 'CASH';
      const accountPhase = accountMode ? driverAccountPhase(deliv.data.status) : null;
      const addressObj = deliv.data.deliveryAddress;
      if (!addressObj) return null;
      const isOwnAwaitingPickup = !!(deliv.data.isOwnDelivery && deliv.data.status === 'READY' && accountPhase !== 'preparing' && accountPhase !== 'waiting');
      const statusLabel = accountPhase === 'preparing' ? 'En preparación'
        : accountPhase === 'waiting' ? 'Esperando actualización'
        : deliv.data.isSupportDelivery && !deliv.pickedUp ? 'En recogida'
        : deliv.data.isOwnDelivery && deliv.data.status === 'READY' ? 'Listo para recoger'
        : deliv.arrived ? 'En destino' : 'En camino';
      const waitingStatus = statusLabel === 'En preparación' || statusLabel === 'Esperando actualización';
      const transitStatus = statusLabel === 'En camino' || statusLabel === 'En recogida';
      const statusTone = waitingStatus
        ? darkMode ? 'border-amber-900/30 bg-amber-950/40 text-amber-300' : 'border-amber-200/60 bg-amber-50 text-amber-800'
        : transitStatus
          ? darkMode ? 'border-sky-900/30 bg-sky-950/40 text-sky-300' : 'border-sky-200/60 bg-sky-50 text-sky-700'
          : darkMode ? 'border-emerald-900/30 bg-emerald-950/40 text-emerald-300' : 'border-emerald-200/60 bg-emerald-50 text-emerald-700';
      const distanceKm = driverPos && Number.isFinite(addressObj.latitude) && Number.isFinite(addressObj.longitude)
        ? haversineKm(driverPos.lat, driverPos.lng, addressObj.latitude, addressObj.longitude)
        : null;
      const canRelease = accountMode && releaseEnabled && releasableVersions[deliv.token];

      return (
        <article
          key={deliv.token}
          className={`relative rounded-[24px] border p-4 transition-shadow ${darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}
        >
          {index === 0 && activeList.length > 1 && (
            <span className={`absolute left-4 top-0 -translate-y-1/2 rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${darkMode ? 'bg-red-950 text-red-300' : 'bg-red-700 text-white'}`}>
              Siguiente
            </span>
          )}

          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={() => handleChooseAsNext(deliv.token)}
              className="min-w-0 flex-1 rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/50 active:opacity-80"
              aria-label={`Ver entrega de ${fullCustomerName(deliv.data.customer)}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${statusTone}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${waitingStatus ? 'bg-amber-500' : transitStatus ? 'bg-sky-500' : 'bg-emerald-500'}`} />
                  {statusLabel}
                </span>
                {index > 0 && <span className={`text-[11px] font-bold ${textTertiary}`}>Parada {index + 1}</span>}
              </div>

              <h3 className={`mt-2.5 truncate text-lg font-black tracking-tight ${textPrimary}`}>
                {typeof deliv.data.dailyCounter === 'number' && (
                  <span className={`mr-1.5 ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>
                    #{String(deliv.data.dailyCounter).padStart(2, '0')} ·
                  </span>
                )}
                {fullCustomerName(deliv.data.customer)}
              </h3>

              <div className="mt-2 flex items-start gap-2">
                <MapPin className={`mt-0.5 h-4 w-4 shrink-0 ${textTertiary}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm font-semibold leading-tight ${darkMode ? 'text-zinc-200' : 'text-neutral-800'}`}>
                    {addressObj.street} {addressObj.number}
                  </p>
                  <p className={`mt-0.5 truncate text-xs ${textSecondary}`}>
                    {addressObj.neighborhood}, {addressObj.city}
                  </p>
                </div>
              </div>

              {addressObj.reference && (
                <p className={`mt-2 line-clamp-2 text-xs leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-neutral-500'}`}>
                  Referencia: {addressObj.reference}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {isCash ? (
                  <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-extrabold ${darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
                    <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                    Cobrar ${deliv.data.totalAmount.toFixed(2)}
                  </span>
                ) : (
                  <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-bold ${darkMode ? 'bg-emerald-950/40 text-emerald-300' : 'bg-emerald-50 text-emerald-700'}`}>
                    <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                    Pagado con tarjeta
                  </span>
                )}
                {distanceKm !== null && (
                  <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-bold ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-700'}`}>
                    <Route className="h-3.5 w-3.5" aria-hidden="true" />
                    {distanceKm < 1 ? `${Math.round(distanceKm * 1000)} m` : `${distanceKm.toFixed(1)} km`} aprox.
                  </span>
                )}
                {deliv.data.isSupportDelivery && (
                  <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-bold ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-700'}`}>
                    <Store className="h-3.5 w-3.5" aria-hidden="true" />
                    {deliv.data.restaurant.name}
                  </span>
                )}
              </div>
            </button>

            {canRelease && (
              <button
                type="button"
                disabled={accountBusy}
                onClick={() => setReleasePrompt({ id: deliv.token, version: releasableVersions[deliv.token] })}
                className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'}`}
              >
                Liberar
              </button>
            )}
          </div>

          <div className="mt-4">
            {accountPhase === 'preparing' || accountPhase === 'waiting' ? (
              <div className={`flex min-h-11 items-center justify-center gap-2 rounded-2xl border px-3 text-xs font-bold ${darkMode ? 'border-zinc-800 bg-zinc-950/40 text-zinc-300' : 'border-neutral-200 bg-neutral-50 text-neutral-600'}`}>
                <Clock className="h-4 w-4" aria-hidden="true" />
                Espera a que el pedido esté listo
              </div>
            ) : isOwnAwaitingPickup ? (
              <button
                type="button"
                disabled={accountBusy}
                onClick={() => handleChooseAsNext(deliv.token)}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                <Package className="h-[18px] w-[18px]" aria-hidden="true" />
                Recoger pedido
              </button>
            ) : deliv.data.isSupportDelivery && !deliv.pickedUp ? (
              isWaitingHandover(deliv.token) ? (
                <button
                  type="button"
                  disabled
                  className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold ${darkMode ? 'border-emerald-900/40 bg-emerald-950/30 text-emerald-300' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}
                >
                  <span className={`h-4 w-4 animate-spin rounded-full border-2 ${darkMode ? 'border-emerald-300/40 border-t-emerald-300' : 'border-emerald-600/30 border-t-emerald-600'}`} aria-hidden="true" />
                  Esperando confirmación
                </button>
              ) : (
                <button
                  type="button"
                  disabled={notifying}
                  onClick={() => { triggerHaptic([40]); void handleLlegueRestauranteForToken(deliv.token); }}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                >
                  {notifying
                    ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                    : <Store className="h-[18px] w-[18px]" aria-hidden="true" />}
                  ¡Llegué al restaurante!
                </button>
              )
            ) : deliv.data.isSupportDelivery && deliv.pickedUp && deliv.data.status === 'PICKED_UP' ? (
              <button
                type="button"
                disabled={notifying}
                onClick={() => { triggerHaptic([40]); void handleLlegueRestauranteForToken(deliv.token); }}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                {notifying
                  ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                  : <Route className="h-[18px] w-[18px]" aria-hidden="true" />}
                Iniciar entrega
              </button>
            ) : !deliv.arrived ? (
              <button
                type="button"
                disabled={notifying}
                onClick={() => { triggerHaptic([40]); void handleLlegueForToken(deliv.token); }}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                {notifying
                  ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                  : <Navigation className="h-[18px] w-[18px]" aria-hidden="true" />}
                ¡Ya llegué!
              </button>
            ) : (
              <button
                type="button"
                disabled={accountBusy}
                onClick={() => {
                  triggerHaptic([30]);
                  if (deliv.data.isOwnDelivery && deliv.data.paymentMethod !== 'CASH') setSelectedToken(deliv.token);
                  else handleDeliverDirectly(deliv.token);
                }}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                <Check className="h-[18px] w-[18px]" aria-hidden="true" />
                Entregar pedido
              </button>
            )}
          </div>

          {!accountMode && (
            <button
              type="button"
              onClick={(e) => handleRemoveDelivery(deliv.token, e)}
              className={`mt-3 flex min-h-11 w-full items-center justify-center rounded-2xl border px-4 text-xs font-bold transition active:scale-[0.98] ${darkMode ? 'border-zinc-800 text-zinc-400 hover:bg-zinc-800' : 'border-neutral-200 text-neutral-500 hover:bg-neutral-50'}`}
              aria-label={`Quitar de ruta la entrega de ${fullCustomerName(deliv.data.customer)}`}
            >
              Quitar de ruta
            </button>
          )}
        </article>
      );
    };

    return (
      <div className={`min-h-[100dvh] font-sans antialiased pb-[calc(6rem+env(safe-area-inset-bottom))] transition-colors duration-300 ${darkMode ? 'bg-[#09090b]' : 'bg-[#f6f6f7]'} ${textPrimary}`}>
        {backExitToast}
        <DriverPullToRefresh disabled={accountBusy || submitting || adding || showAddModal || showConfirmModal || Boolean(releasePrompt)} onRefresh={loadAndSyncTicket} />
        {assignmentNotice && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 px-4 py-[max(1.25rem,env(safe-area-inset-top))] backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="driver-assignment-modal-title" aria-describedby="driver-assignment-modal-description" onClick={() => setAssignmentNotice(null)}>
            <div className={`relative w-full max-w-sm overflow-hidden rounded-[28px] border shadow-[0_28px_90px_rgba(0,0,0,0.35)] ${darkMode ? 'border-zinc-700 bg-zinc-900 text-white' : 'border-black/5 bg-white text-neutral-900'}`} onClick={event => event.stopPropagation()}>
              <div className="relative overflow-hidden bg-[#bb0a0e] px-5 pb-5 pt-5 text-white">
                <span className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-white/10" aria-hidden="true" />
                <span className="pointer-events-none absolute -bottom-12 left-8 h-24 w-24 rounded-full bg-black/10" aria-hidden="true" />
                <div className="relative flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/15 text-white" aria-hidden="true"><Package className="h-6 w-6" /></span>
                    <div className="min-w-0">
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-white/75">WingsLab Reparto</p>
                      <h2 id="driver-assignment-modal-title" className="mt-1 text-xl font-black leading-tight tracking-tight">
                        {assignmentNotice.count === 1 ? 'Nueva entrega asignada' : `${assignmentNotice.count} nuevas entregas asignadas`}
                      </h2>
                    </div>
                  </div>
                  <button type="button" onClick={() => setAssignmentNotice(null)} aria-label="Cerrar aviso" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25 active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="p-5">
                <p id="driver-assignment-modal-description" className={`text-sm leading-relaxed ${darkMode ? 'text-zinc-300' : 'text-neutral-600'}`}>
                  {assignmentNotice.count === 1
                    ? 'El restaurante te asignó un nuevo pedido. Revisa sus datos y comienza la entrega cuando estés listo.'
                    : `El restaurante te asignó ${assignmentNotice.count} pedidos nuevos. Revisa cada entrega antes de salir.`}
                </p>
                <button type="button" autoFocus onClick={() => { setAssignmentNotice(null); setSection('inicio'); window.scrollTo({ top: 0 }); }} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white shadow-[0_8px_20px_-10px_rgba(185,28,28,0.8)] transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">
                  Ver mis entregas
                </button>
              </div>
            </div>
          </div>
        )}
        {releasePrompt && <ReleaseConfirmation busy={accountBusy} darkMode={darkMode} onCancel={() => setReleasePrompt(null)} onConfirm={() => {
          const { id, version } = releasePrompt;
          if (!releaseEnabled || releasableVersions[id] !== version) { setReleasePrompt(null); return; }
          void accountController.current?.release(id, version).finally(() => setReleasePrompt(null));
        }} />}

        {/* ── HEADER DE LA APP ── */}
        <header className="wl-header wl-official-header sticky top-0 z-50 pt-[env(safe-area-inset-top)]">
          <div className="wl-delivery-header-inner">
            <button
              type="button"
              onClick={() => { setSection('inicio'); window.scrollTo({ top: 0 }); }}
              className="wl-delivery-brand cursor-pointer appearance-none border-0 bg-transparent p-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              aria-label="WingsLab Reparto · Ir al inicio"
              title="Ir al inicio"
            >
              <img className="wl-logo-on-light" src={redWordmark.src} alt="" />
              <img className="wl-logo-on-dark" src={whiteWordmark.src} alt="" />
              <span>Reparto</span>
            </button>
            <div className="flex shrink-0 items-center gap-1.5">
              <span
                title={online ? 'Conectado' : 'Sin conexión'}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${online
                  ? darkMode ? 'border-emerald-900/40 bg-emerald-950/30 text-emerald-300' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : darkMode ? 'border-amber-900/40 bg-amber-950/30 text-amber-300' : 'border-amber-200 bg-amber-50 text-amber-800'}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {online ? 'En línea' : 'Sin conexión'}
              </span>
              <button
                type="button"
                onClick={() => { setSection('cuenta'); window.scrollTo({ top: 0 }); }}
                title={`${gpsUi.label} · Toca para ver detalles`}
                aria-label={`Ubicación GPS: ${gpsUi.label}. Ir a Cuenta`}
                className={`grid h-7 w-7 place-items-center rounded-full border transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${gpsUiState === 'active'
                  ? darkMode ? 'border-emerald-900/40 bg-emerald-950/30 text-emerald-300' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : gpsUiState === 'denied' || gpsUiState === 'unavailable'
                    ? darkMode ? 'border-amber-900/40 bg-amber-950/30 text-amber-300' : 'border-amber-200 bg-amber-50 text-amber-700'
                    : gpsUiState === 'pending' || gpsUiState === 'suppressed'
                      ? darkMode ? 'border-sky-900/40 bg-sky-950/30 text-sky-300' : 'border-sky-200 bg-sky-50 text-sky-700'
                      : darkMode ? 'border-zinc-700 bg-zinc-900 text-zinc-400' : 'border-neutral-200 bg-white text-neutral-500'}`}
              >
                <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-lg px-4">
          {syncWarning}
          {error && (
            <div role="status" className={`mt-3 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${darkMode ? 'border-red-900/40 bg-red-950/20 text-red-300' : 'border-red-200 bg-red-50 text-red-700'}`}>
              <p className="min-w-0">{error}</p>
              <button type="button" onClick={() => void loadAndSyncTicket()} className="min-h-10 shrink-0 rounded-xl px-3 text-sm font-bold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600">
                Reintentar
              </button>
            </div>
          )}

          {/* ── INICIO ── */}
          <div hidden={section !== 'inicio'}>
            <section aria-labelledby="shift-heading" className={`mt-4 rounded-[24px] border p-4 ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Route className={`h-4 w-4 ${darkMode ? 'text-red-400' : 'text-red-700'}`} aria-hidden="true" />
                  <h2 id="shift-heading" className={`text-sm font-extrabold tracking-tight ${textPrimary}`}>Tu jornada</h2>
                </div>
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${darkMode ? 'border-zinc-700 bg-zinc-800/70 text-zinc-200' : 'border-neutral-200 bg-white text-neutral-700'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${activeList.length > 0 ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                  {accountMode && error ? 'No disponible' : activeList.length > 0 ? 'En curso' : accountMode ? 'Sin pendientes' : 'Sin pendientes locales'}
                </span>
              </div>
              {accountMode ? (
                error ? (
                  <p className={`mt-3 rounded-2xl p-3 text-sm leading-relaxed ${darkMode ? 'bg-zinc-800/70 text-zinc-300' : 'bg-neutral-100 text-neutral-700'}`}>
                    No se pudo consultar la ruta de cuenta.
                  </p>
                ) : (
                  <>
                    <div className={`mt-3 grid grid-cols-3 divide-x ${darkMode ? 'divide-zinc-800' : 'divide-neutral-100'}`}>
                      {[
                        { label: 'Activos', value: activeList.length, detail: 'En ruta' },
                        { label: 'Entregadas', value: todayCount ?? '—', detail: 'Hoy' },
                        { label: 'Distancia', value: driverPos ? kmDriven.toFixed(1) : '—', detail: driverPos ? 'km · sesión' : 'Sin GPS' },
                      ].map(({ label, value, detail }) => (
                        <div key={label} className="min-w-0 px-3 first:pl-0 last:pr-0">
                          <p className={`text-[10px] font-bold uppercase tracking-wide ${textTertiary}`}>{label}</p>
                          <p className={`mt-0.5 text-xl font-black leading-tight tracking-tight tabular-nums ${textPrimary}`}>{value}</p>
                          <p className={`mt-0.5 truncate text-[10px] ${textSecondary}`}>{detail}</p>
                        </div>
                      ))}
                    </div>
                    {totalDeliveredAmount > 0 && (
                      <p className={`mt-3 border-t pt-2.5 text-[11px] ${darkMode ? 'border-zinc-800 text-zinc-400' : 'border-neutral-100 text-neutral-500'}`}>
                        Total de pedidos finalizados:{' '}
                        <span className={`font-extrabold ${darkMode ? 'text-zinc-200' : 'text-neutral-700'}`}>
                          ${totalDeliveredAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </span>{' '}
                        · no es ganancia
                      </p>
                    )}
                  </>
                )
              ) : (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {[
                      { label: 'Pendientes locales', value: activeList.length },
                      { label: 'Finalizadas locales', value: completedList.length },
                      { label: 'Desde el escaneo', value: deliveries.length ? shiftTimeLabel : '—' },
                      { label: 'Distancia GPS', value: driverPos ? `${kmDriven.toFixed(1)} km` : '—' },
                    ].map(({ label, value }) => (
                      <div key={label} className={`rounded-2xl border px-3 py-2.5 ${darkMode ? 'border-zinc-800 bg-zinc-900/50' : 'border-neutral-100 bg-neutral-50'}`}>
                        <p className={`text-[10px] font-bold uppercase tracking-wide ${textTertiary}`}>{label}</p>
                        <p className={`mt-0.5 text-lg font-black leading-tight tabular-nums ${textPrimary}`}>{value}</p>
                      </div>
                    ))}
                  </div>
                  <p className={`mt-3 text-[11px] leading-relaxed ${textSecondary}`}>
                    Los registros locales son temporales y no equivalen al historial de hoy. El GPS solo acumula distancia mientras se recibe ubicación; se reinicia al recargar.
                  </p>
                </>
              )}
            </section>

            {accountMode && driverPush.supported && !driverPush.isSubscribed && (
              <section aria-label="Notificaciones de nuevos pedidos" className={`mt-3 flex items-center gap-3 rounded-[22px] border p-3.5 ${darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}>
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${driverPush.permission === 'denied' ? (darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-700') : (darkMode ? 'bg-red-950/40 text-red-300' : 'bg-red-50 text-red-700')}`} aria-hidden="true">
                  <Bell className="h-[19px] w-[19px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-xs font-extrabold ${textPrimary}`}>{driverPush.permission === 'denied' ? 'Notificaciones bloqueadas' : 'Activa los avisos de pedidos'}</p>
                  <p className={`mt-0.5 text-[11px] leading-snug ${textSecondary}`}>
                    {driverPush.permission === 'denied'
                      ? 'Permite las notificaciones desde los ajustes del navegador para recibir pedidos asignados.'
                      : driverPush.error || 'Recibe una notificación push cuando el restaurante te asigne un pedido.'}
                  </p>
                </div>
                {driverPush.permission !== 'denied' && (
                  <button type="button" disabled={driverPush.busy} onClick={() => void driverPush.subscribe()} className={`min-h-10 shrink-0 rounded-xl px-3.5 text-xs font-extrabold transition active:scale-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'bg-red-600 text-white hover:bg-red-500' : 'bg-red-700 text-white hover:bg-red-800'}`}>
                    {driverPush.busy ? 'Activando…' : 'Activar'}
                  </button>
                )}
              </section>
            )}

            {accountMode && available.message && (
              <p role="status" className={`mt-3 rounded-2xl border px-4 py-3 text-sm font-medium ${darkMode ? 'border-amber-900/40 bg-amber-950/20 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                {available.message}
              </p>
            )}
            {activeList.length === 0 ? (
              <section aria-labelledby="driver-ready-heading" className={`mt-4 rounded-[28px] border p-5 ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-[11px] font-extrabold uppercase tracking-wider ${darkMode ? 'text-red-400' : 'text-red-700'}`}>
                      {accountMode ? (error ? 'No disponible' : 'Disponible') : completedList.length ? 'Ruta local completada' : 'Sin entregas locales'}
                    </p>
                    <h2 id="driver-ready-heading" className={`mt-1 text-[22px] font-black leading-tight tracking-tight ${textPrimary}`}>
                      {accountMode ? 'Listo para tu próximo reparto' : 'Agrega una entrega con su QR'}
                    </h2>
                    <p className={`mt-1.5 text-sm leading-snug ${textSecondary}`}>
                      {accountMode
                        ? error
                          ? 'No se pudo consultar la ruta de cuenta. Reintenta cuando el servicio esté disponible.'
                          : available.loading && available.orders.length === 0
                            ? 'Consultando pedidos disponibles…'
                            : available.orders.length > 0
                              ? `Hay ${available.orders.length} ${available.orders.length === 1 ? 'pedido disponible' : 'pedidos disponibles'} para tomar ahora.`
                              : 'No tienes pedidos activos. Cuando haya disponible, aparecerá aquí.'
                        : 'Escanea el código QR del pedido o pega su enlace para comenzar.'}
                    </p>
                  </div>
                  <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-red-950/40 text-red-300' : 'bg-red-50 text-red-700'}`}>
                    <Package className="h-6 w-6" aria-hidden="true" />
                  </span>
                </div>
                <div className="mt-5 space-y-2">
                  {accountMode && (
                    <button
                      type="button"
                      disabled={availableBusy}
                      onClick={() => { setSection('disponibles'); window.scrollTo({ top: 0 }); }}
                      className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${darkMode ? 'border-red-900/50 bg-red-950/30 text-red-200 hover:bg-red-950/50' : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'}`}
                    >
                      <Package className="h-[18px] w-[18px]" aria-hidden="true" />
                      Ver pedidos disponibles{available.orders.length > 0 ? ` (${available.orders.length})` : ''}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={availableBusy}
                    onClick={openAddModal}
                    className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 bg-zinc-900/40 text-zinc-100 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
                  >
                    <QrCode className="h-[18px] w-[18px]" aria-hidden="true" />
                    Escanear QR o pegar enlace
                  </button>
                </div>
              </section>
            ) : (
              <section aria-labelledby="active-orders-heading" className="mt-4">
                <div className="mb-3 flex items-end justify-between gap-3 px-1">
                  <div className="min-w-0">
                    <h2 id="active-orders-heading" className={`text-xl font-black tracking-tight ${textPrimary}`}>
                      {accountMode ? 'Tus pedidos activos' : 'Ruta activa'}
                    </h2>
                    <p className={`mt-0.5 text-sm ${textSecondary}`}>
                      {accountMode ? 'Sigue el siguiente paso de cada entrega.' : 'Paradas guardadas en este dispositivo.'}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${darkMode ? 'bg-zinc-800 text-zinc-200' : 'border border-black/[0.06] bg-white text-neutral-700'}`}>
                    {activeList.length}
                  </span>
                </div>
                <div className="space-y-3">
                  {activeList.map((deliv, index) => renderActiveOrderCard(deliv, index))}
                </div>
                <button
                  type="button"
                  disabled={availableBusy}
                  onClick={openAddModal}
                  className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-800 bg-zinc-900/40 text-zinc-200 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
                >
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                  Escanear QR o pegar enlace
                </button>
              </section>
            )}

            {accountMode && activeList.length === 0 && available.orders.length > 0 && (
              <section aria-labelledby="available-preview-heading" className="mt-5">
                <div className="mb-3 flex items-center justify-between gap-3 px-1">
                  <div className="min-w-0">
                    <h2 id="available-preview-heading" className={`text-lg font-black tracking-tight ${textPrimary}`}>Pedidos disponibles</h2>
                    <p className={`mt-0.5 text-xs ${textSecondary}`}>Puedes tomarlos ahora</p>
                  </div>
                  <button
                    type="button"
                    disabled={availableBusy}
                    onClick={() => { setSection('disponibles'); window.scrollTo({ top: 0 }); }}
                    className={`min-h-10 shrink-0 rounded-full px-3 text-sm font-bold transition active:scale-[0.97] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'text-red-300 hover:bg-red-950/30' : 'text-red-700 hover:bg-red-50'}`}
                  >
                    Ver todos ({available.orders.length})
                  </button>
                </div>
                <div className="space-y-3">
                  {available.orders.slice(0, 2).map(order => {
                    const ready = order.status === 'READY';
                    return (
                      <article key={order.id} className={`rounded-[24px] border p-4 ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}>
                        <button
                          type="button"
                          onClick={() => { setSection('disponibles'); window.scrollTo({ top: 0 }); }}
                          className="w-full text-left active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/50"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${ready
                              ? darkMode ? 'bg-emerald-950/50 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                              : darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
                              {ready ? <Check className="h-3 w-3" aria-hidden="true" /> : <Clock className="h-3 w-3" aria-hidden="true" />}
                              {ready ? 'Listo para recoger' : 'En preparación'}
                            </span>
                            {order.createdAt && (
                              <span className={`text-[11px] font-semibold ${textTertiary}`}>
                                {new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' }).format(new Date(order.createdAt))}
                              </span>
                            )}
                          </div>
                          <p className={`mt-2.5 text-base font-black tracking-tight ${textPrimary}`}>
                            {order.dailyCounter ? `Pedido #${order.dailyCounter}` : `Pedido · ${order.orderReference.slice(-6)}`}
                          </p>
                          <p className={`mt-0.5 truncate text-sm font-semibold ${darkMode ? 'text-zinc-300' : 'text-neutral-700'}`}>
                            {order.customerName || 'Cliente no disponible'}
                          </p>
                          <p className={`mt-2 flex items-center gap-1.5 text-xs ${textSecondary}`}>
                            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{[order.neighborhood, order.city].filter(Boolean).join(', ') || 'Zona no disponible'}</span>
                          </p>
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            {order.deliveryDistanceKm !== null && (
                              <span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-700'}`}>
                                {new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(order.deliveryDistanceKm)} km aprox.
                              </span>
                            )}
                            {order.cashToCollect !== null && (
                              <span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-extrabold ${darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
                                Cobrar {new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(order.cashToCollect)}
                              </span>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void available.claim(order.id)}
                          disabled={!!available.busy || available.loading || availableBusy}
                          className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                        >
                          {available.busy === order.id
                            ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                            : <Package className="h-4 w-4" aria-hidden="true" />}
                          {available.busy === order.id ? 'Tomando…' : 'Tomar entrega'}
                        </button>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {activeList.length >= 2 && (
              <div className={`mt-4 rounded-[24px] border p-3.5 transition-all ${routeOrder && routeOrder.length > 0
                ? darkMode ? 'border-emerald-900/40 bg-emerald-950/20' : 'border-emerald-200/70 bg-emerald-50'
                : darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-black/[0.06] bg-white'}`}>
                {routeOrder && routeOrder.length > 0 ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${darkMode ? 'bg-emerald-400/10 text-emerald-300' : 'bg-emerald-100 text-emerald-700'}`}>
                        <Route className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className={`text-xs font-black uppercase tracking-wider ${darkMode ? 'text-emerald-300' : 'text-emerald-700'}`}>Ruta inteligente</p>
                        <p className={`mt-0.5 truncate text-[11px] ${textSecondary}`}>{activeList.length} paradas ordenadas</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleUndoRoute}
                      className={`shrink-0 rounded-xl border px-3 py-2 text-[11px] font-bold transition active:scale-95 ${darkMode ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-black/[0.08] text-neutral-600 hover:bg-neutral-100'}`}
                    >
                      Deshacer
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={handleOptimizeRoute} className="flex w-full items-center justify-between gap-3 text-left active:opacity-80">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${darkMode ? 'bg-red-400/10 text-red-300' : 'bg-red-50 text-red-700'}`}>
                        <Route className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className={`text-xs font-black uppercase tracking-wider ${textPrimary}`}>Ordenar mi ruta</p>
                        <p className={`mt-0.5 truncate text-[11px] ${textSecondary}`}>Ordena las {activeList.length} entregas por cercanía y tiempo</p>
                      </div>
                    </div>
                    <span className={`text-lg ${textTertiary}`} aria-hidden="true">›</span>
                  </button>
                )}
              </div>
            )}

            {(totalCashAmount > 0 || totalCashCollected > 0) && (
              <div className={`mt-3 flex items-center gap-3 rounded-[20px] border px-4 py-3 ${darkMode ? 'border-amber-900/30 bg-amber-950/20' : 'border-amber-200/60 bg-amber-50'}`}>
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${darkMode ? 'bg-amber-400/10 text-amber-300' : 'bg-amber-100 text-amber-700'}`}>
                  <Banknote className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-[10px] font-extrabold uppercase tracking-wider ${darkMode ? 'text-amber-400' : 'text-amber-700'}`}>
                    {totalCashAmount > 0 ? 'Efectivo por cobrar' : 'Efectivo cobrado hoy'}
                  </p>
                  <p className={`text-lg font-black leading-tight tracking-tight ${darkMode ? 'text-amber-300' : 'text-amber-950'}`}>
                    ${(totalCashAmount > 0 ? totalCashAmount : totalCashCollected).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                  </p>
                </div>
                {totalCashAmount > 0 && totalCashCollected > 0 && (
                  <span className={`shrink-0 text-[10px] font-bold ${darkMode ? 'text-amber-300' : 'text-amber-800'}`}>
                    +${totalCashCollected.toLocaleString('es-MX', { minimumFractionDigits: 0 })} cobrados
                  </span>
                )}
              </div>
            )}

            {completedList.length > 0 && (
              <div className="mt-6">
                <p className={`mb-2.5 px-1 text-xs font-extrabold uppercase tracking-wide ${textSecondary}`}>Completados ({completedList.length})</p>
                <div className="space-y-2">
                  {completedList.map(deliv => (
                    <button
                      key={deliv.token}
                      type="button"
                      onClick={() => { triggerHaptic([30]); setSelectedToken(deliv.token); }}
                      className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition active:scale-[0.99] ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06]'}`}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${darkMode ? 'bg-emerald-950/50 text-emerald-400' : 'bg-emerald-50 text-emerald-700'}`}>
                          <Check className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className={`block truncate text-sm font-extrabold ${textPrimary}`}>{fullCustomerName(deliv.data.customer)}</span>
                          <span className={`mt-0.5 block text-xs ${textSecondary}`}>
                            {deliv.data.dailyCounter != null ? `Pedido #${String(deliv.data.dailyCounter).padStart(2, '0')}` : 'Pedido finalizado'}
                          </span>
                        </span>
                      </span>
                      <span className={`shrink-0 text-sm font-extrabold tabular-nums ${darkMode ? 'text-zinc-200' : 'text-neutral-800'}`}>
                        ${deliv.data.totalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ── PEDIDOS DISPONIBLES ── */}
          {accountMode && (
            <div hidden={section !== 'disponibles'}>
              <AvailableDeliveries darkMode={darkMode} controller={available} />
            </div>
          )}

          {/* ── HISTORIAL ── */}
          {accountMode && section === 'historial' && <DeliveryHistory darkMode={darkMode} />}

          {/* ── CUENTA ── */}
          {section === 'cuenta' && (
            <section aria-labelledby="account-heading" className="mt-4 space-y-3 pb-4">
              <div className={`rounded-[24px] border p-4 ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'}`}>
                <div className="flex items-center gap-3.5">
                  <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-base font-black ${darkMode ? 'bg-red-950/40 text-red-300' : 'bg-red-50 text-red-700'}`}>
                    {accountMode
                      ? `${driverProfile?.name?.trim().charAt(0) ?? ''}${driverProfile?.lastName?.trim().charAt(0) ?? ''}`.toUpperCase() || 'R'
                      : 'QR'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[11px] font-bold uppercase tracking-wider ${textTertiary}`}>Cuenta de reparto</p>
                    <h2 id="account-heading" className={`mt-0.5 truncate text-lg font-black tracking-tight ${textPrimary}`}>
                      {accountMode ? driverDisplayName : 'Reparto por QR'}
                    </h2>
                    <p className={`mt-0.5 truncate text-xs ${textSecondary}`}>
                      {accountMode ? (driverProfile?.phone || 'Sesión activa en este dispositivo') : 'Entregas guardadas en este dispositivo'}
                    </p>
                  </div>
                </div>
              </div>

              <div className={`overflow-hidden rounded-[24px] border ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06]'}`}>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className={`flex items-center gap-2.5 text-sm font-semibold ${textPrimary}`}>
                    {online ? <Wifi className={`h-4 w-4 ${textSecondary}`} aria-hidden="true" /> : <WifiOff className={`h-4 w-4 ${textSecondary}`} aria-hidden="true" />}
                    Conexión
                  </span>
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${online
                    ? darkMode ? 'bg-emerald-950/40 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                    : darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                    {online ? 'En línea' : 'Sin conexión'}
                  </span>
                </div>
                <div className={`border-t px-4 py-3.5 ${darkMode ? 'border-zinc-800' : 'border-neutral-100'}`}>
                  <div className="flex items-center justify-between gap-3">
                    <span className={`flex items-center gap-2.5 text-sm font-semibold ${textPrimary}`}>
                      <Navigation className={`h-4 w-4 ${textSecondary}`} aria-hidden="true" />
                      Ubicación GPS
                    </span>
                    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${gpsUiState === 'active'
                      ? darkMode ? 'bg-emerald-950/40 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
                      : gpsUiState === 'denied' || gpsUiState === 'unavailable'
                        ? darkMode ? 'bg-amber-950/40 text-amber-300' : 'bg-amber-50 text-amber-800'
                        : gpsUiState === 'pending' || gpsUiState === 'suppressed'
                          ? darkMode ? 'bg-sky-950/40 text-sky-300' : 'bg-sky-50 text-sky-700'
                          : darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-600'}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${gpsUiState === 'active' ? 'bg-emerald-500' : gpsUiState === 'denied' || gpsUiState === 'unavailable' ? 'bg-amber-500' : gpsUiState === 'pending' || gpsUiState === 'suppressed' ? 'bg-sky-500' : 'bg-neutral-400'}`} />
                      {gpsUi.label}
                    </span>
                  </div>
                  <p className={`mt-1.5 pl-6 text-xs leading-relaxed ${textSecondary}`}>{gpsUi.description}</p>
                  {gpsErrorCode !== null && gpsUiState !== 'standby' && gpsUiState !== 'denied' && (
                    <p role="status" className={`mt-2 ml-6 text-[11px] leading-relaxed ${darkMode ? 'text-amber-300' : 'text-amber-800'}`}>
                      {driverLocationErrorMessage(gpsErrorCode)}
                    </p>
                  )}
                  {gpsActionLabel && (
                    <button
                      type="button"
                      disabled={gpsActionBusy}
                      onClick={() => void activateLocationFromAccount()}
                      className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-xs font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-800 hover:bg-neutral-50'}`}
                    >
                      {gpsActionBusy ? 'Solicitando ubicación…' : gpsActionLabel}
                    </button>
                  )}
                </div>
              </div>

              <div className={`overflow-hidden rounded-[24px] border ${cardBg} ${darkMode ? 'border-zinc-800' : 'border-black/[0.06]'}`}>
                <button
                  type="button" role="switch" aria-checked={darkMode}
                  onClick={() => {
                    const preference = darkMode ? 'light' : 'dark';
                    try { localStorage.setItem('wingslab.theme', preference); } catch {}
                    window.dispatchEvent(new CustomEvent('wingslab:theme', { detail: preference }));
                  }}
                  className={`flex min-h-[56px] w-full items-center gap-3 px-4 text-left text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'hover:bg-zinc-800/60' : 'hover:bg-neutral-50'}`}
                >
                  <Moon className={`h-5 w-5 shrink-0 ${textSecondary}`} aria-hidden="true" />
                  <span className="flex-1">Modo oscuro</span>
                  <span className="wl-theme-switch" aria-hidden="true"><i /></span>
                </button>
              </div>

              {accountMode ? (
                <button
                  type="button"
                  disabled={accountBusy}
                  onClick={() => {
                    const session = readDriverSession(localStorage);
                    if (!session) { router.replace('/reparto/acceso'); return; }
                    setAccountBusy(true);
                    void logoutDriver(localStorage, session).then(() => unsubscribeBrowserPush()).then(() => router.replace('/reparto/acceso')).catch(() => {
                      setError('No se pudo confirmar el cierre de sesión. Comprueba tu conexión e intenta de nuevo.');
                    }).finally(() => setAccountBusy(false));
                  }}
                  className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-red-900/60 bg-red-950/20 text-red-300 hover:bg-red-950/40' : 'border-red-200 bg-white text-red-700 hover:bg-red-50'}`}
                >
                  <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
                  Cerrar sesión
                </button>
              ) : (
                <p className={`px-1 text-xs leading-relaxed ${textSecondary}`}>
                  Los registros locales son temporales y no equivalen a un historial de cuenta.
                </p>
              )}
            </section>
          )}
        </main>

        {/* ── NAVEGACIÓN INFERIOR ── */}
        {!showAddModal && !currentDelivered && (
          <nav aria-label="Navegación de reparto" className={`fixed inset-x-0 bottom-0 z-[60] border-t pb-[env(safe-area-inset-bottom)] backdrop-blur ${darkMode ? 'border-zinc-800 bg-zinc-950/95' : 'border-neutral-200/90 bg-white/95'}`}>
            <div className={`mx-auto grid max-w-lg ${accountMode ? 'grid-cols-4' : 'grid-cols-2'} px-2 py-1`}>
              {([
                { id: 'inicio' as const, label: 'Inicio', Icon: Home },
                ...(accountMode ? [{ id: 'disponibles' as const, label: 'Pedidos', Icon: Package, badge: available.orders.length }] : []),
                ...(accountMode ? [{ id: 'historial' as const, label: 'Historial', Icon: History }] : []),
                { id: 'cuenta' as const, label: 'Cuenta', Icon: UserRound },
              ]).map(({ id, label, Icon, badge }) => (
                <button
                  key={id}
                  type="button"
                  aria-current={section === id ? 'page' : undefined} disabled={availableBusy}
                  onClick={() => { setSection(id); window.scrollTo({ top: 0 }); }}
                  className={`relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[10px] font-bold transition-colors disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${section === id
                    ? darkMode ? 'text-red-300' : 'text-red-700'
                    : textSecondary}`}
                >
                  <span className="relative grid h-7 w-12 place-items-center">
                    <Icon className="h-[21px] w-[21px]" strokeWidth={section === id ? 2.4 : 2} aria-hidden="true" />
                    {typeof badge === 'number' && badge > 0 && (
                      <span className={`absolute -top-1 right-2 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-black leading-none ${darkMode ? 'bg-red-500 text-white' : 'bg-red-700 text-white'}`}>
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </span>
                  {label}
                  {section === id && <span aria-hidden="true" className="absolute inset-x-5 top-0 h-0.5 rounded-b-full bg-red-600" />}
                </button>
              ))}
            </div>
          </nav>
        )}

        {/* ── MODAL "AGREGAR ENTREGA" ── */}
        {showAddModal && (
          <div className="fixed inset-0 z-[110] flex items-end justify-center sm:items-center sm:p-4">
            <style dangerouslySetInnerHTML={{ __html: `
              @keyframes modalFadeIn {
                from { opacity: 0; }
                to { opacity: 1; }
              }
              @keyframes modalScaleUp {
                from { transform: scale(0.96); opacity: 0; }
                to { transform: scale(1); opacity: 1; }
              }
              .animate-modal-fade-in {
                animation: modalFadeIn 0.2s ease-out forwards;
              }
              .animate-modal-scale-up {
                animation: modalScaleUp 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
              }
            `}} />

            <div
              className="absolute inset-0 bg-black/50 backdrop-blur-[2px] animate-modal-fade-in"
              onClick={closeAddModal}
            />

            <div
              ref={addModalRef}
              role="dialog" aria-modal="true" aria-labelledby="add-delivery-title"
              aria-describedby="add-delivery-description"
              onKeyDown={(event) => {
                if (event.key === 'Escape') { event.preventDefault(); closeAddModal(); }
                if (event.key !== 'Tab') return;
                const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'));
                const first = focusable[0], last = focusable[focusable.length - 1];
                if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
              }}
              className={`relative max-h-[calc(100dvh-1rem)] w-full max-w-md overflow-y-auto rounded-t-[28px] border p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl animate-modal-scale-up sm:rounded-[28px] sm:p-6 ${cardBg} ${cardBorder}`}
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-neutral-300 dark:bg-zinc-700 sm:hidden" aria-hidden="true" />
              <button
                type="button"
                onClick={closeAddModal}
                aria-label="Cerrar"
                className={`absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'}`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>

              <div className="flex items-start gap-3 pr-10">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-400' : 'bg-red-50 text-red-700'}`}>
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 id="add-delivery-title" className={`text-lg font-black tracking-tight ${textPrimary}`}>Agregar entrega</h3>
                  <p id="add-delivery-description" className={`mt-0.5 text-sm ${textSecondary}`}>
                    Escanea el QR del pedido o pega su enlace.
                  </p>
                </div>
              </div>

              {/* Selector de modo */}
              <div className={`mt-4 grid grid-cols-2 gap-1 rounded-2xl border p-1 ${darkMode ? 'border-zinc-800 bg-zinc-900' : 'border-black/[0.04] bg-neutral-100'}`}>
                <button
                  type="button"
                  aria-pressed={addMode === 'qr'}
                  onClick={() => switchAddMode('qr')}
                  className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition ${addMode === 'qr'
                    ? 'bg-red-700 text-white shadow-sm'
                    : darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  Escanear QR
                </button>
                <button
                  type="button"
                  aria-pressed={addMode === 'link'}
                  onClick={() => switchAddMode('link')}
                  className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition ${addMode === 'link'
                    ? 'bg-red-700 text-white shadow-sm'
                    : darkMode ? 'text-zinc-400' : 'text-neutral-600'}`}
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  Pegar enlace
                </button>
              </div>

              {/* Contenido según modo */}
              {addMode === 'choose' ? (
                <p className={`mt-5 text-center text-sm ${textSecondary}`}>Elige cómo agregar la entrega. La cámara solo se abrirá si eliges escanear.</p>
              ) : addMode === 'qr' ? (
                <div className="mt-4">
                  <div
                    id={scannerContainerId}
                    className="w-full overflow-hidden rounded-2xl border bg-black"
                    style={{ minHeight: '220px' }}
                  />
                  <p className={`mt-2 text-center text-[11px] ${textTertiary}`}>
                    Apunta la cámara al código QR del pedido.
                  </p>
                  {accountMode && scanRetry && (
                    <button
                      type="button"
                      onClick={() => { scanGate.current.retry(); setScanRetry(false); setAddError(''); }}
                      className="mt-3 min-h-11 w-full rounded-2xl bg-red-700 py-3 text-xs font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600"
                    >
                      Reintentar escaneo
                    </button>
                  )}
                </div>
              ) : (
                <div className="mt-4">
                  <input
                    aria-label="Enlace del pedido"
                    type={accountMode ? 'password' : 'text'}
                    autoComplete="off"
                    inputMode="url"
                    value={linkInput}
                    onChange={(e) => setLinkInput(e.target.value)}
                    placeholder="Pega aquí el enlace del QR…"
                    className={`w-full rounded-2xl border px-4 py-3.5 text-sm transition-all focus:outline-none focus:ring-2 focus:ring-red-400/50 ${darkMode
                      ? 'border-zinc-800 bg-[#0a0a0a] text-white placeholder:text-zinc-700'
                      : 'border-neutral-200 bg-neutral-50 text-neutral-900 placeholder:text-neutral-400'}`}
                  />
                  <button
                    type="button"
                    disabled={adding || !linkInput.trim()}
                    onClick={handleAddByLink}
                    className="mt-3 min-h-12 w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white shadow-[0_8px_20px_-10px_rgba(185,28,28,0.8)] transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600"
                  >
                    {adding ? 'Agregando…' : 'Agregar a la ruta'}
                  </button>
                </div>
              )}

              {addError && (
                <div role="alert" className={`mt-3 rounded-2xl border px-4 py-3 text-xs font-semibold ${darkMode ? 'border-red-900/40 bg-red-950/20 text-red-400' : 'border-red-200/60 bg-red-50 text-red-600'}`}>
                  {addError}
                </div>
              )}

              <button
                type="button"
                onClick={closeAddModal}
                className={`mt-4 min-h-12 w-full rounded-2xl border py-3 text-xs font-bold transition active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode
                  ? 'border-zinc-800 bg-zinc-900/40 text-zinc-300 hover:bg-zinc-800'
                  : 'border-neutral-200 bg-neutral-50 text-neutral-600 hover:bg-neutral-100'}`}
              >
                Cerrar
              </button>
            </div>
          </div>
        )}

        {waitingOnKitchen && currentTicket && (
          <div role="dialog" aria-modal="true" aria-labelledby="driver-waiting-title" className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 px-4 py-6">
            <div className={`max-h-[calc(100dvh-3rem)] w-full max-w-sm overflow-y-auto rounded-[28px] border p-6 text-center shadow-2xl ${cardBg} ${cardBorder} ${textPrimary}`}>
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400"><Package className="h-7 w-7" aria-hidden="true" /></span>
              <p className={`mt-4 text-xs font-bold uppercase tracking-wider ${textSecondary}`}>{currentTicket.dailyCounter != null ? `Pedido #${String(currentTicket.dailyCounter).padStart(2, '0')}` : 'Número de pedido no disponible'}</p>
              <h2 id="driver-waiting-title" className="mt-2 text-2xl font-black">{driverAccountPhase(currentTicket.status) === 'preparing' ? 'En preparación' : 'Esperando actualización'}</h2>
              <p className={`mt-2 text-sm leading-relaxed ${textSecondary}`}>Espera a que el restaurante marque el pedido como listo antes de recogerlo e iniciar la entrega.</p>
              <button type="button" onClick={() => void loadAndSyncTicket()} className="mt-6 min-h-12 w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800">Actualizar estado</button>
              <button type="button" onClick={() => { setClaimConfirmation(false); setSelectedToken(null); }} className={`mt-3 min-h-12 w-full rounded-2xl border px-4 text-sm font-bold ${cardBorder}`}>Volver a mis entregas</button>
            </div>
            {claimConfirmation && <div role="dialog" aria-modal="true" aria-labelledby="driver-assigned-title" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 px-4 py-6"><div className={`w-full max-w-sm rounded-[28px] border p-6 text-center shadow-2xl ${cardBg} ${cardBorder} ${textPrimary}`}><span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><Check className="h-7 w-7" aria-hidden="true" /></span><h2 id="driver-assigned-title" className="mt-4 text-xl font-black">Entrega asignada</h2><p className={`mt-2 text-sm leading-relaxed ${textSecondary}`}>El restaurante aún está preparando el pedido. Podrás recogerlo cuando esté listo.</p><button type="button" autoFocus onClick={() => setClaimConfirmation(false)} className="mt-5 min-h-12 w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white">Ver entrega</button></div></div>}
          </div>
        )}
        {currentDelivered && currentTicket && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="delivery-completed-title">
            <div className={`relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-[28px] border p-5 text-center shadow-2xl sm:p-6 ${cardBg} ${cardBorder}`}>
              <div className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${darkMode ? 'bg-emerald-950/50 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}>
                <svg aria-hidden="true" className="h-8 w-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4.5 4.5L19 7" /></svg>
              </div>
              <h2 id="delivery-completed-title" className={`mt-4 text-xl font-extrabold tracking-tight ${textPrimary}`}>¡Entrega completada!</h2>
              <p className={`mt-1.5 text-sm ${textSecondary}`}>Entregado a {fullCustomerName(currentTicket.customer)}</p>
              <div className={`mt-5 rounded-2xl border p-4 text-left ${darkMode ? 'border-zinc-700 bg-zinc-800/60' : 'border-neutral-100 bg-neutral-50'}`}>
                <div className="flex items-start justify-between gap-3 text-sm"><span className={textSecondary}>Pedido</span><span className={`text-right font-semibold ${textPrimary}`}>{currentTicket.dailyCounter != null ? `#${String(currentTicket.dailyCounter).padStart(2, '0')}` : 'Número no disponible'}</span></div>
                <div className="mt-3 flex items-center justify-between gap-3 text-sm"><span className={textSecondary}>Pago</span><span className={`text-right font-semibold ${textPrimary}`}>{currentTicket.paymentMethod === 'CASH' ? 'Efectivo' : 'Tarjeta'}</span></div>
                <div className={`mt-3 flex items-center justify-between border-t pt-3 text-sm ${divider}`}><span className={textSecondary}>Total</span><span className={`text-lg font-extrabold ${textPrimary}`}>${currentTicket.totalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span></div>
              </div>
              {currentTicket.customer.phone && (
                <div className="mt-4 flex gap-2">
                  <a href={`tel:${currentTicket.customer.phone}`} className={`flex min-h-12 flex-1 items-center justify-center rounded-2xl border px-3 text-sm font-bold ${cardBorder} ${textPrimary}`}>Llamar</a>
                </div>
              )}
              <button type="button" onClick={() => { triggerHaptic([40, 20]); setSelectedToken(null); }} className="mt-4 min-h-12 w-full rounded-2xl bg-red-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">
                {activeCount > 0 ? `Volver al inicio · ${activeCount} pendientes` : 'Volver al inicio'}
              </button>
            </div>
          </div>
        )}
        {gpsHelpOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center px-4 py-[max(1.5rem,env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-labelledby="gps-help-title">
            <div className="absolute inset-0 bg-black/60" onClick={() => { if (!gpsActionBusy) setGpsHelpOpen(false); }} />
            <div className={`relative w-full max-w-sm rounded-[28px] border p-5 shadow-2xl ${cardBg} ${cardBorder} ${textPrimary}`}>
              <span className={`grid h-12 w-12 place-items-center rounded-2xl ${darkMode ? 'bg-amber-400/10 text-amber-300' : 'bg-amber-50 text-amber-700'}`}>
                <Navigation className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 id="gps-help-title" className="mt-4 text-lg font-black tracking-tight">Activar ubicación</h2>
              <p className={`mt-1.5 text-sm leading-relaxed ${textSecondary}`}>
                El permiso de ubicación está bloqueado. Habilítalo para compartir tu posición durante la entrega.
              </p>
              <LocationInstructions darkMode={darkMode} />
              {gpsHelpMessage && (
                <p role="alert" className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium leading-relaxed ${darkMode ? 'border-amber-900/40 bg-amber-950/20 text-amber-300' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                  {gpsHelpMessage}
                </p>
              )}
              <button
                type="button"
                autoFocus
                disabled={gpsActionBusy}
                onClick={() => void retryFromHelpModal()}
                className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
              >
                {gpsActionBusy ? 'Comprobando…' : 'Ya lo activé, reintentar'}
              </button>
              <button
                type="button"
                disabled={gpsActionBusy}
                onClick={() => setGpsHelpOpen(false)}
                className={`mt-2 min-h-11 w-full rounded-2xl text-sm font-bold transition disabled:opacity-50 ${textSecondary}`}
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ══════════════════════════════════════
  // VISTA: PEDIDO NO ENCONTRADO
  // ══════════════════════════════════════
  if (!currentTicket) {
    return (
      <div className={`flex min-h-[100dvh] flex-col items-center justify-center px-4 text-center ${bg}`}>
        <p className={`text-xs ${textSecondary}`}>No se encontró información del pedido.</p>
        <button 
          onClick={() => setSelectedToken(null)} 
          className="mt-4 px-4 py-2 bg-sky-400 text-white rounded-xl text-xs font-bold transition active:scale-95 active-scale"
        >
          Volver
        </button>
      </div>
    );
  }

  const confirmation = claimConfirmation && (
    <div role="dialog" aria-modal="true" aria-labelledby="driver-claim-confirmation" className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 px-4 py-6">
      <div className={`w-full max-w-sm rounded-[28px] border p-6 text-center shadow-2xl ${cardBg} ${cardBorder}`}>
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"><Check className="h-7 w-7" aria-hidden="true" /></span>
        <h2 id="driver-claim-confirmation" className={`mt-4 text-xl font-black ${textPrimary}`}>Entrega asignada</h2>
        <p className={`mt-2 text-sm leading-relaxed ${textSecondary}`}>{currentTicket.status === 'PREPARING' ? 'El restaurante aún está preparando el pedido. Podrás recogerlo cuando esté listo.' : 'Ya tienes esta entrega asignada. Revisa el pedido antes de recogerlo.'}</p>
        <button type="button" autoFocus onClick={() => setClaimConfirmation(false)} className="mt-5 min-h-12 w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">Ver entrega</button>
      </div>
    </div>
  );

  const addressObj = currentTicket.deliveryAddress;
  if (!addressObj) return <p className="text-sm text-neutral-500">Dirección no disponible</p>;
  const addressText = `${addressObj.street} ${addressObj.number}, ${addressObj.neighborhood}, ${addressObj.city}`;
  const currentItemCount = (currentTicket.items || []).reduce((total, item) => total + (Number(item.quantity) || 0), 0);

  // Solo mostrar distancia con un GPS reciente del repartidor, nunca del restaurante.
  const hasFreshDriverPosition = driverPos && driverPositionAt !== null &&
    deliveryClock - driverPositionAt <= 120000 && driverPositionAt <= deliveryClock + 10000;
  const deliveryDistanceKm =
    hasFreshDriverPosition && driverPos && Number.isFinite(addressObj.latitude) && Number.isFinite(addressObj.longitude)
      ? haversineKm(
          driverPos.lat,
          driverPos.lng,
          addressObj.latitude,
          addressObj.longitude
        )
      : null;

  const isCash = currentTicket.paymentMethod === 'CASH';
  const ownDeliveryAwaitingPickup = !!currentTicket.isOwnDelivery && currentTicket.status === 'READY';

  // ══════════════════════════════════════
  // FASE 1 (SOLO APOYO A RED): DIRÍGETE AL RESTAURANTE ORIGEN A RECOGER
  // ══════════════════════════════════════
  if (currentTicket.isSupportDelivery && !currentPickedUp && !currentSupportStarted) {
    const pickupName = currentTicket.restaurant.name;
    const pickupAddress = currentTicket.restaurant.address || 'Restaurante origen';
    const pickupMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickupAddress)}`;
    const pickupWazeUrl = currentTicket.restaurant.latitude && currentTicket.restaurant.longitude
      ? `https://waze.com/ul?ll=${currentTicket.restaurant.latitude},${currentTicket.restaurant.longitude}&navigate=yes`
      : null;
    const isCashPickup = currentTicket.paymentMethod === 'CASH';

    // El repartidor YA llegó y el restaurante origen debe confirmar la entrega
    if (isWaitingHandover(selectedToken || '')) {
      const requiresHandoverPin = Boolean(currentTicket.handoverPin);

      return (
        <div className={`min-h-[100dvh] font-sans antialiased pb-12 transition-colors duration-300 ${bg} ${textPrimary}`}>
          <header className={`sticky top-0 z-50 border-b backdrop-blur-md transition-all duration-300 pt-[env(safe-area-inset-top)] ${
            darkMode ? 'bg-[#09090b]/90 border-zinc-800/60' : 'bg-white/90 border-black/[0.04]'
          }`}>
            <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-3">
              <div className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-xl shadow-sm ${
                  darkMode ? 'bg-sky-400/10 text-sky-300' : 'bg-sky-50 text-sky-500'
                }`}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-11.25v4.5m0 0H7.5m4.5 0h4.5" />
                  </svg>
                </span>
                <span className={`text-[12px] font-extrabold uppercase tracking-widest ${darkMode ? 'text-zinc-200' : 'text-neutral-800'}`}>WingsLab Reparto</span>
              </div>
              <button
                type="button"
                onClick={() => { triggerHaptic([20]); setSelectedToken(null); }}
                className={`rounded-xl px-3 py-2 text-[11px] font-bold transition active:scale-95 active-scale border ${
                  darkMode ? 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800' : 'bg-white border-black/[0.06] text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                Volver
              </button>
            </div>
          </header>

          <main className="mx-auto max-w-lg px-4 pb-20">
            <div className="mt-4 flex items-center gap-2">
              <span className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Fase 1 de 2</span>
              <div className={`flex-1 h-1.5 overflow-hidden rounded-full ${darkMode ? 'bg-white/10' : 'bg-black/10'}`}>
                <div className="h-full w-1/2 bg-sky-400 rounded-full" />
              </div>
            </div>

            <div className={`mt-3 rounded-[28px] p-6 text-white shadow-[0_12px_40px_rgba(0,0,0,0.1)] ${
              darkMode ? 'bg-gradient-to-br from-emerald-800 to-emerald-950' : 'bg-gradient-to-br from-emerald-500 to-emerald-700'
            }`}>
              <div className="flex items-center gap-3">
                <span className="relative flex h-6 w-6">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-60" />
                  <span className="relative inline-flex h-6 w-6 rounded-full bg-white/30" />
                </span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">Llegaste al restaurante</p>
                  <h1 className="text-2xl font-black tracking-tight mt-1">Esperando confirmación</h1>
                </div>
              </div>
              <p className="text-sm font-medium mt-3 opacity-95">
                Notificamos a <strong>{pickupName}</strong> que llegaste por el pedido{' '}
                <strong>{currentTicket.dailyCounter != null ? `#${String(currentTicket.dailyCounter).padStart(2, '0')}` : '(número no disponible)'}</strong> de{' '}
                <strong>{currentTicket.customer.name}</strong>. Entrégale lo necesario y espera
                a que confirme la entrega para iniciar el reparto.
              </p>
            </div>

            {/* Resumen del pedido: número y comensal */}
            <div className={`mt-4 rounded-[28px] border p-5 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Número de pedido</p>
                  <p className={`mt-1 text-lg font-black tracking-tight truncate ${textPrimary}`}>{currentTicket.dailyCounter != null ? `#${String(currentTicket.dailyCounter).padStart(2, '0')}` : 'No disponible'}</p>
                </div>
                <div className="min-w-0 text-right">
                  <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Comensal</p>
                  <p className={`mt-1 text-lg font-black tracking-tight truncate ${textPrimary}`}>{currentTicket.customer.name}</p>
                </div>
              </div>
            </div>

            {/* PIN de entrega, si el pedido requiere validación del restaurante */}
            {requiresHandoverPin && currentTicket.handoverPin && (
              <div className={`mt-4 rounded-[28px] border p-6 text-center shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
                <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>PIN de entrega</p>
                <p className={`mt-2 text-5xl font-black tracking-[0.4em] font-mono ${textPrimary}`}>
                  {currentTicket.handoverPin}
                </p>
                <p className={`mt-3 text-xs leading-relaxed ${textSecondary}`}>
                  Muéstrale este código al restaurante <strong className={textPrimary}>{pickupName}</strong>.
                  Ellos lo validarán para liberar la entrega y te pagarán el{' '}
                  <strong className={textPrimary}>envío</strong> en efectivo.
                </p>
                <div className={`mt-3 rounded-2xl border px-4 py-3 flex items-center justify-between ${
                  darkMode ? 'border-emerald-800/50 bg-emerald-950/30' : 'border-emerald-200 bg-emerald-50'
                }`}>
                  <span className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Cobrarás por el envío</span>
                  <span className={`text-lg font-black ${darkMode ? 'text-emerald-300' : 'text-emerald-700'}`}>
                    {currentTicket.deliveryFee ? `$${currentTicket.deliveryFee.toFixed(2)}` : 'Tarifa de envío'}
                  </span>
                </div>
              </div>
            )}

            {/* Cobro en efectivo: solo el total del pedido, sin el envío */}
            {isCashPickup && (
              <div className={`mt-4 rounded-[28px] border p-5 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
                <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Cobro en la recogida</p>
                <p className={`mt-2 text-xs leading-relaxed ${textSecondary}`}>
                  El comensal te paga en <strong className={textPrimary}>efectivo el total al entregar</strong>.
                  De ese cobro te quedas <strong className={textPrimary}>{currentTicket.deliveryFee ? `$${currentTicket.deliveryFee.toFixed(2)}` : 'la tarifa'}</strong> por el envío;
                  el resto es del restaurante. Aquí solo recoges el pedido.
                </p>
              </div>
            )}
            {!isCashPickup && !requiresHandoverPin && (
              <div className={`mt-4 rounded-[28px] border p-5 ${cardBg} ${cardBorder}`}>
                <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Pago con tarjeta</p>
                <p className={`mt-2 text-xs leading-relaxed ${textSecondary}`}>El pago ya fue procesado. El restaurante confirmará la entrega del pedido.</p>
              </div>
            )}

            <div className={`mt-5 flex items-center justify-center gap-2 rounded-2xl px-4 py-4 text-xs font-bold border ${
              darkMode ? 'bg-zinc-900 border-zinc-800 text-zinc-300' : 'bg-neutral-100 border-black/[0.06] text-neutral-600'
            }`}>
              <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
              <span>Esperando confirmación del restaurante…</span>
            </div>
          </main>
        </div>
      );
    }

    return (
      <div className={`min-h-[100dvh] font-sans antialiased pb-12 transition-colors duration-300 ${bg} ${textPrimary}`}>
        <header className={`sticky top-0 z-50 border-b backdrop-blur-md transition-all duration-300 pt-[env(safe-area-inset-top)] ${
          darkMode ? 'bg-[#09090b]/90 border-zinc-800/60' : 'bg-white/90 border-black/[0.04]'
        }`}>
          <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              <span className={`flex h-7 w-7 items-center justify-center rounded-xl shadow-sm ${
                darkMode ? 'bg-sky-400/10 text-sky-300' : 'bg-sky-50 text-sky-500'
              }`}>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 0 1-3 0 1.5 1.5 0 0 1 3 0ZM18.75 18.75a1.5 1.5 0 0 1-3 0 1.5 1.5 0 0 1 3 0ZM6.75 18.75h10.5m-10.5-6h7.5L18 18.75m-6.75-6V8.25h5.25L18.75 12" />
                </svg>
              </span>
              <span className={`text-[12px] font-extrabold uppercase tracking-widest ${darkMode ? 'text-zinc-200' : 'text-neutral-800'}`}>WingsLab Reparto</span>
            </div>
            <button
              type="button"
              onClick={() => { triggerHaptic([20]); setSelectedToken(null); }}
              className={`rounded-xl px-3 py-2 text-[11px] font-bold transition active:scale-95 active-scale border ${
                darkMode ? 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800' : 'bg-white border-black/[0.06] text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              Volver
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-lg px-4 pb-20">
          <div className="mt-4 flex items-center gap-2">
            <span className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Fase 1 de 2</span>
            <div className={`flex-1 h-1.5 overflow-hidden rounded-full ${darkMode ? 'bg-white/10' : 'bg-black/10'}`}>
              <div className="h-full w-1/2 bg-sky-400 rounded-full" />
            </div>
          </div>

          <div className={`mt-3 rounded-[28px] p-6 text-white shadow-[0_12px_40px_rgba(0,0,0,0.1)] ${
            darkMode ? 'bg-gradient-to-br from-sky-700 to-sky-900' : 'bg-gradient-to-br from-sky-400 to-sky-600'
          }`}>
            <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">Recogida</p>
            <h1 className="text-2xl font-black tracking-tight mt-1">Dirígete al restaurante</h1>
            <p className="text-sm font-semibold mt-3 flex items-center gap-2">
              <Store className="h-5 w-5 shrink-0" aria-hidden="true" /> {pickupName}
            </p>
            <p className="text-xs mt-1 opacity-90">{pickupAddress}</p>
          </div>

          <div className={`mt-3 rounded-[28px] border p-5 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
            <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>Cobro en la recogida</p>
            {isCashPickup ? (
              <p className={`mt-2 text-xs leading-relaxed ${textSecondary}`}>
                El comensal paga en <strong className={textPrimary}>efectivo el total</strong> al entregar. Aquí solo recoges el pedido.
              </p>
            ) : (
              <p className={`mt-2 text-xs leading-relaxed ${textSecondary}`}>
                El comensal ya pagó en línea (incluido el envío). Al recoger el pedido, el restaurante
                te entrega en efectivo el envío:{' '}
                <strong className={textPrimary}>{currentTicket.deliveryFee ? `$${currentTicket.deliveryFee.toFixed(2)}` : 'la tarifa de envío'}</strong>.
              </p>
            )}
            {currentTicket.supportRestaurant?.name && (
              <div className={`mt-3 flex items-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-bold ${
                darkMode ? 'bg-emerald-950/20 border-emerald-900/30 text-emerald-300' : 'bg-emerald-50 border-emerald-200/60 text-emerald-700'
              }`}>
                <span>🤝</span>
                <span>Entregas como: {currentTicket.supportRestaurant.name}</span>
              </div>
            )}
          </div>

          {/* Mapa de la recogida */}
          <div className={`mt-3 rounded-[28px] border p-5 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
            {currentTicket.restaurant.latitude && currentTicket.restaurant.longitude && (
              <button
                type="button"
                onClick={() => { triggerHaptic([40]); setNavOpenFor('pickup'); }}
                className="w-full mb-3 flex items-center justify-center gap-2 rounded-2xl bg-sky-500 py-3.5 text-sm font-black text-white shadow-lg shadow-sky-500/30 transition active:scale-[0.97] hover:bg-sky-400"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" />
                  <circle cx="12" cy="9" r="2.5" />
                </svg>
                Navegar al restaurante
              </button>
            )}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <a
                href={pickupMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => triggerHaptic([30])}
                className={`flex-1 flex items-center justify-center gap-1.5 rounded-2xl border py-3 text-xs font-bold transition active:scale-95 active-scale shadow-sm ${
                  darkMode ? 'bg-zinc-900 border-zinc-800 text-zinc-200 hover:bg-zinc-800' : 'bg-white border-black/[0.08] text-neutral-800 hover:bg-neutral-50'
                }`}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 6.75 3 9v11.25l6-2.25m0-11.25 6 2.25m-6-2.25V20.25m6-11.25 6-2.25V18l-6 2.25m0-11.25V20.25" />
                </svg>
                Google Maps
              </a>
              {pickupWazeUrl && (
                <a
                  href={pickupWazeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => triggerHaptic([30])}
                  className={`flex-1 flex items-center justify-center gap-1.5 rounded-2xl border py-3 text-xs font-bold transition active:scale-95 active-scale shadow-sm ${
                    darkMode ? 'bg-zinc-900 border-zinc-800 text-zinc-200 hover:bg-zinc-800' : 'bg-white border-black/[0.08] text-neutral-800 hover:bg-neutral-50'
                  }`}
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5" />
                  </svg>
                  Waze
                </a>
              )}
            </div>
          </div>

          {llegueError && (
            <div className={`mt-3 rounded-2xl px-4 py-3 text-xs font-semibold border ${darkMode ? 'bg-red-950/20 border-red-900/40 text-red-400' : 'bg-red-50 border-red-200/60 text-red-600'}`}>
              {llegueError}
            </div>
          )}

          <button
            type="button"
            disabled={notifying}
            onClick={() => { triggerHaptic([40]); void handleLlegueRestaurante(); }}
            className="mt-6 w-full flex items-center justify-center gap-2 rounded-2xl bg-sky-600 py-4 text-sm font-black uppercase tracking-wider text-white hover:bg-sky-500 active:scale-[0.98] active-scale disabled:opacity-50 shadow-[0_8px_24px_0_rgba(14,165,233,0.3)] transition-all"
          >
            {notifying ? (
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />
              </svg>
            )}
            ¡Llegué al restaurante!
          </button>
        </main>

        {navOpenFor === 'pickup' && currentTicket.restaurant.latitude && currentTicket.restaurant.longitude && (
          <DriverTurnByTurnOverlay
            destination={{
              lat: currentTicket.restaurant.latitude,
              lng: currentTicket.restaurant.longitude,
              label: pickupName,
              emoji: '🏪',
            }}
            initialDriverPos={driverPos}
            dark={darkMode}
            onExit={() => setNavOpenFor(null)}
          />
        )}
      </div>
    );
  }

  // ══════════════════════════════════════
  // VISTA 2: DETALLE DEL PEDIDO (ACCIÓN)
  // ══════════════════════════════════════
  return (
    <div className={`min-h-[100dvh] font-sans antialiased pb-12 transition-colors duration-300 ${darkMode ? 'bg-[#09090b]' : 'bg-[#f7f7f8]'} ${textPrimary}`}>
      {backExitToast}
      {syncWarning}
      {confirmation}
      
      {/* ── HEADER DE DETALLE PREMIUM ── */}
      <header className="wl-header wl-official-header sticky top-0 z-50 pt-[env(safe-area-inset-top)]">
        <div className="wl-official-header-inner">
          <button
            type="button"
            onClick={() => { triggerHaptic([20]); setSelectedToken(null); }}
            className="wl-header-status"
            aria-label="Volver al tablero de reparto"
          >
            <svg className="wl-header-status-arrow" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="3" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
            </svg>
            <span>Volver</span>
          </button>
          <button
            type="button"
            onClick={() => { triggerHaptic([20]); setSelectedToken(null); setSection('inicio'); window.scrollTo({ top: 0 }); }}
            className="wl-official-logo cursor-pointer appearance-none border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            aria-label="WingsLab Reparto · Ir al inicio"
            title="Ir al inicio"
          >
            <img className="wl-logo-on-light" src={officialWordmark.src} width={783} height={229} alt="" fetchPriority="high" />
            <img className="wl-logo-on-dark" src={officialWhiteWordmark.src} width={783} height={229} alt="" />
          </button>
          <div className="wl-header-actions-right">
            <span className="wl-driver-header-status">
              <i aria-hidden="true" />
              Reparto
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-lg px-4 pb-20">

        {ownDeliveryAwaitingPickup && !claimConfirmation && confirmedPickupToken !== selectedToken && reviewPickupToken !== selectedToken && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 py-[max(1.5rem,env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-labelledby="pickup-prompt-title" onKeyDown={(event) => { if (event.key === 'Escape') setSelectedToken(null); }}>
            <div className={`w-full max-w-sm rounded-[28px] border p-6 shadow-2xl ${darkMode ? 'border-zinc-700 bg-zinc-900' : 'border-neutral-100 bg-white'}`}>
              <div className="flex flex-col items-center text-center">
                <span className={`grid h-14 w-14 place-items-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-400' : 'bg-red-50 text-red-600'}`}><Package className="h-6 w-6" aria-hidden="true" /></span>
                <p className={`mt-5 text-[11px] font-bold uppercase tracking-[0.16em] ${darkMode ? 'text-red-400' : 'text-red-600'}`}>{currentTicket.dailyCounter != null ? `Pedido #${currentTicket.dailyCounter}` : 'Recogida del pedido'}</p>
                <h2 id="pickup-prompt-title" className={`mt-2 text-xl font-bold tracking-tight ${textPrimary}`}>¿Ya tienes el pedido?</h2>
                <p className={`mt-2 text-sm leading-relaxed ${textSecondary}`}>Revisa su contenido antes de salir.</p>
              </div>
              <button type="button" autoFocus onClick={() => setReviewPickupToken(selectedToken)} className="mt-6 min-h-[52px] w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">Sí, revisar pedido</button>
              <button type="button" onClick={() => setSelectedToken(null)} className={`mt-2 min-h-11 w-full rounded-2xl text-sm font-bold ${textSecondary}`}>Volver a mis entregas</button>
            </div>
          </div>
        )}
        {ownDeliveryAwaitingPickup && confirmedPickupToken === selectedToken && reviewPickupToken !== selectedToken && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 py-[max(1.5rem,env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-labelledby="pickup-start-title" onKeyDown={(event) => { if (event.key === 'Escape' && !notifying) setSelectedToken(null); }}>
          <div className={`w-full max-w-md rounded-[28px] border p-5 shadow-2xl ${darkMode ? 'border-zinc-700 bg-zinc-900' : 'border-neutral-100 bg-white'}`}>
            <div className="flex items-start gap-3">
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-400' : 'bg-red-50 text-red-600'}`}>
                <Package className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className={`text-[10px] font-black uppercase tracking-[0.18em] ${darkMode ? 'text-red-400' : 'text-red-600'}`}>{currentTicket.dailyCounter != null ? `Pedido #${currentTicket.dailyCounter}` : 'Pedido revisado'}</p>
                <h2 id="pickup-start-title" className={`mt-1 text-xl font-black tracking-tight ${textPrimary}`}>Todo listo para salir</h2>
                <p className={`mt-1 text-sm leading-relaxed ${textSecondary}`}>Pedido revisado. Inicia la entrega cuando estés listo para salir.</p>
              </div>
            </div>
            {llegueError && <p role="alert" className="mt-3 text-xs font-semibold text-red-600">{llegueError}</p>}
            <button type="button" autoFocus disabled={notifying} onClick={openGpsConsent} className="mt-5 min-h-[52px] w-full rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50">
              {notifying ? 'Iniciando…' : 'Iniciar entrega'}
            </button>
            <button type="button" disabled={notifying} onClick={() => setSelectedToken(null)} className={`mt-2 min-h-11 w-full rounded-2xl text-sm font-bold disabled:opacity-50 ${textSecondary}`}>Volver a mis entregas</button>
          </div>
          </div>
        )}

        {gpsConsentOpen && (
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 px-4 py-[max(1.5rem,env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-labelledby="gps-consent-title" aria-describedby="gps-consent-description">
            <div className={`w-full max-w-sm rounded-[28px] border p-5 shadow-2xl ${cardBg} ${cardBorder} ${textPrimary}`}>
              <span className={`grid h-12 w-12 place-items-center rounded-2xl ${darkMode ? 'bg-sky-400/10 text-sky-300' : 'bg-sky-50 text-sky-700'}`}>
                <Navigation className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 id="gps-consent-title" className="mt-4 text-lg font-black tracking-tight">Permiso de ubicación</h2>
              <p id="gps-consent-description" className={`mt-1.5 text-sm leading-relaxed ${textSecondary}`}>
                Para compartir tu ubicación con el cliente durante la entrega y calcular la ruta, permite el acceso a tu ubicación.
              </p>

              {gpsConsentErrorCode === null ? (
                <>
                  <div className={`mt-4 flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-xs leading-relaxed ${darkMode ? 'border-zinc-800 bg-zinc-950/40 text-zinc-300' : 'border-neutral-100 bg-neutral-50 text-neutral-600'}`}>
                    <Navigation className={`mt-0.5 h-4 w-4 shrink-0 ${textSecondary}`} aria-hidden="true" />
                    <span>El GPS solo se usará mientras la entrega esté en camino. Puedes continuar sin ubicación si lo prefieres.</span>
                  </div>
                  <button
                    type="button"
                    autoFocus
                    disabled={gpsConsentBusy}
                    onClick={() => void handleAllowLocationAndStart()}
                    className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50"
                  >
                    {gpsConsentBusy
                      ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />Solicitando ubicación…</>
                      : <><Navigation className="h-[18px] w-[18px]" aria-hidden="true" />Permitir ubicación</>}
                  </button>
                  <button
                    type="button"
                    disabled={gpsConsentBusy}
                    onClick={startDeliveryWithoutLocation}
                    className={`mt-2 flex min-h-12 w-full items-center justify-center rounded-2xl border px-4 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-zinc-100 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
                  >
                    Continuar sin ubicación
                  </button>
                  <button
                    type="button"
                    disabled={gpsConsentBusy}
                    onClick={() => { setGpsConsentOpen(false); setGpsConsentErrorCode(null); }}
                    className={`mt-1 min-h-11 w-full rounded-2xl text-sm font-bold transition disabled:opacity-50 ${textSecondary}`}
                  >
                    Cancelar
                  </button>
                </>
              ) : (
                <>
                  <div role="alert" className={`mt-4 rounded-2xl border px-4 py-3 text-xs font-semibold leading-relaxed ${darkMode ? 'border-amber-900/40 bg-amber-950/20 text-amber-300' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                    {driverLocationErrorMessage(gpsConsentErrorCode)}
                  </div>
                  {gpsConsentErrorCode === 1 && <LocationInstructions darkMode={darkMode} />}
                  <button
                    type="button"
                    autoFocus
                    disabled={gpsConsentBusy}
                    onClick={() => void handleAllowLocationAndStart()}
                    className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                  >
                    {gpsConsentBusy ? 'Solicitando ubicación…' : 'Reintentar'}
                  </button>
                  <button
                    type="button"
                    disabled={gpsConsentBusy}
                    onClick={startDeliveryWithoutLocation}
                    className={`mt-2 flex min-h-12 w-full items-center justify-center rounded-2xl border px-4 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'border-zinc-700 text-zinc-100 hover:bg-zinc-800' : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'}`}
                  >
                    Continuar sin ubicación
                  </button>
                  <button
                    type="button"
                    disabled={gpsConsentBusy}
                    onClick={() => { setGpsConsentOpen(false); setGpsConsentErrorCode(null); }}
                    className={`mt-1 min-h-11 w-full rounded-2xl text-sm font-bold transition disabled:opacity-50 ${textSecondary}`}
                  >
                    Cancelar
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {ownDeliveryAwaitingPickup && reviewPickupToken === selectedToken && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 px-4 py-6" role="dialog" aria-modal="true" aria-labelledby="pickup-review-title">
            <div className={`flex max-h-[min(85dvh,680px)] w-full max-w-md flex-col overflow-hidden rounded-[28px] border shadow-2xl ${cardBg} ${cardBorder}`}>
              <div className="shrink-0 border-b border-neutral-200/70 px-5 py-5 dark:border-zinc-700 sm:px-6">
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"><Package className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-600 dark:text-red-400">{currentTicket.dailyCounter != null ? `Pedido #${String(currentTicket.dailyCounter).padStart(2, '0')}` : 'Detalle del pedido'}</p>
                    <h2 id="pickup-review-title" className={`mt-1 text-lg font-bold tracking-tight ${textPrimary}`}>Revisa el contenido</h2>
                    <p className={`mt-1 text-sm leading-relaxed ${textSecondary}`}>Asegúrate de llevar los productos correctos.</p>
                  </div>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
                {Boolean(currentTicket.items?.length) && <p className={`mb-3 text-xs font-bold uppercase tracking-wide ${textSecondary}`}>Productos · {currentTicket.items!.reduce((total, item) => total + item.quantity, 0)} {currentTicket.items!.reduce((total, item) => total + item.quantity, 0) === 1 ? 'unidad' : 'unidades'}</p>}
                {currentTicket.items?.length ? currentTicket.items.map(item => (
                  <div key={item.id} className="flex items-start gap-3 border-b border-neutral-100 py-3 last:border-0 dark:border-zinc-800">
                    <span className="relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-neutral-100 text-neutral-400 dark:bg-zinc-800 dark:text-zinc-500">
                      <Package className="h-6 w-6" aria-hidden="true" />
                      {item.product?.image && <img src={item.product.image} alt="" className="absolute inset-0 h-full w-full object-cover" onError={(event) => { event.currentTarget.style.display = 'none'; }} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={`break-words text-sm font-extrabold ${textPrimary}`}>{item.product?.name || 'Producto'}</p>
                      {item.weightG ? <p className={`mt-0.5 text-xs ${textSecondary}`}>{item.weightG} g</p> : null}
                      {item.options?.length > 0 && <p className={`mt-1 text-xs leading-relaxed ${textSecondary}`}>{item.options.map(option => option.name).join(' · ')}</p>}
                      {item.specialInstructions && <p className={`mt-1 text-xs leading-relaxed ${textSecondary}`}>Nota: {item.specialInstructions}</p>}
                    </div>
                    <span aria-label={`Cantidad: ${item.quantity}`} className="shrink-0 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700 dark:bg-red-400/10 dark:text-red-300">×{item.quantity}</span>
                  </div>
                )) : <p role="alert" className="py-4 text-sm text-red-600">No se pudo cargar el contenido del pedido. Actualiza la página antes de continuar.</p>}
              </div>
              <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-neutral-200/70 p-4 dark:border-zinc-700">
                <button type="button" onClick={() => setReviewPickupToken(null)} className="min-h-12 rounded-xl border border-neutral-200 px-3 text-sm font-bold text-neutral-600 transition hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800">Volver</button>
                <button type="button" disabled={!currentTicket.items?.length} onClick={() => { setConfirmedPickupToken(selectedToken); setReviewPickupToken(null); }} className="min-h-12 rounded-xl bg-red-700 px-3 text-sm font-bold text-white transition hover:bg-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50">Todo correcto</button>
              </div>
            </div>
          </div>
        )}

        <div
          ref={(element) => {
            element?.toggleAttribute('inert', ownDeliveryAwaitingPickup && confirmedPickupToken !== selectedToken);
          }}
          aria-disabled={ownDeliveryAwaitingPickup && confirmedPickupToken !== selectedToken}
          className={ownDeliveryAwaitingPickup && confirmedPickupToken !== selectedToken ? 'opacity-50' : undefined}
        >
        {/* ── CLIENTE + CONTACTO ── */}
        <div className={`mt-4 rounded-[28px] border p-5 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className={`text-[10px] font-black uppercase tracking-[0.18em] ${textSecondary}`}>Entregar a</p>
              <h1 className={`text-xl font-black tracking-tight mt-1 truncate ${textPrimary}`}>{fullCustomerName(currentTicket.customer)}</h1>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">              <a
                href={`tel:${currentTicket.customer.phone}`}
                onClick={() => triggerHaptic([30])}
                className={`flex h-11 w-11 items-center justify-center rounded-xl transition-all active:scale-90 border shadow-sm ${
                  darkMode 
                    ? 'bg-zinc-800 border-zinc-700 text-zinc-100 hover:bg-zinc-700'
                    : 'bg-neutral-900 border-neutral-900 text-white hover:bg-neutral-800'
                }`}
                aria-label="Llamar al cliente"
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                  <path fillRule="evenodd" d="M1.5 4.5a3 3 0 0 1 3-3h1.372c.86 0 1.61.586 1.819 1.42l1.105 4.423a1.875 1.875 0 0 1-.694 1.955l-1.293.97a15.216 15.216 0 0 0 5.58 5.58l.97-1.293a1.875 1.875 0 0 1 1.955-.694l4.423 1.105c.834.209 1.42.959 1.42 1.82V19.5a3 3 0 0 1-3 3h-2.25C8.552 22.5 1.5 15.448 1.5 6.75V4.5Z" clipRule="evenodd" />
                </svg>
              </a>
            </div>
          </div>
        </div>

        {/* ── DIRECCIÓN ── */}
        <div className={`mt-3 rounded-[28px] border p-5 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
          <div className="flex items-start gap-3.5">
            <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full shadow-sm ${
              darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-700'
            }`}>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1 1 15 0Z" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-base font-extrabold leading-snug ${textPrimary}`}>{addressObj.street} {addressObj.number}</p>
              <p className={`text-xs mt-1 ${textSecondary}`}>{addressObj.neighborhood}, {addressObj.city}</p>
              {deliveryDistanceKm !== null && (
                <span className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold tracking-wide uppercase ${
                  darkMode ? 'bg-sky-400/10 text-sky-400' : 'bg-sky-50 text-sky-700'
                }`}>
                  A tu destino: aprox. {deliveryDistanceKm < 1 ? `${Math.round(deliveryDistanceKm * 1000)} m` : `${deliveryDistanceKm.toFixed(1)} km`} en línea recta
                </span>
              )}
              {deliveryDistanceKm === null && <p className={`mt-2 text-[11px] ${textSecondary}`}>{driverPositionAt === null ? 'Distancia disponible al iniciar el reparto y recibir GPS.' : 'GPS desactualizado · Esperando ubicación para calcular la distancia.'}</p>}
              {accountMode && activeTrackingTokens && (gpsUiState === 'suppressed' || gpsWarning) && (
                <div role="status" className={`mt-2 rounded-xl border px-3 py-2 text-xs leading-relaxed ${darkMode ? 'border-amber-900/40 bg-amber-950/30 text-amber-300' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                  <p>{gpsUiState === 'suppressed' ? 'Ubicación desactivada para esta entrega. Actívala desde Cuenta para compartir tu posición.' : gpsWarning}</p>
                  <button
                    type="button"
                    onClick={() => { setSelectedToken(null); setSection('cuenta'); window.scrollTo({ top: 0 }); }}
                    className="mt-1 min-h-8 font-bold underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600"
                  >
                    Revisar ubicación
                  </button>
                </div>
              )}
            </div>
          </div>

          {addressObj.reference && (
            <div className={`mt-4 rounded-2xl px-4 py-3 text-xs leading-relaxed flex gap-2.5 border ${
              darkMode 
                ? 'bg-zinc-900/40 border-zinc-800 text-zinc-300' 
                : 'bg-neutral-50 border-black/[0.03] text-neutral-600'
            }`}>
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{addressObj.reference}</span>
            </div>
          )}

          {/* Navegación dentro de la aplicación */}
          <div className="mt-4">
            {addressObj.latitude && addressObj.longitude ? (
              <button
                type="button"
                onClick={() => { triggerHaptic([40]); setNavOpenFor('delivery'); }}
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-4 py-3 text-sm font-bold shadow-sm transition active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
                  darkMode
                    ? 'border-red-900/60 bg-red-950/20 text-red-300 hover:bg-red-950/40'
                    : 'border-red-200 bg-white text-red-700 hover:bg-red-50'
                }`}
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" />
                  <circle cx="12" cy="9" r="2.5" />
                </svg>
                Navegar al domicilio
              </button>
            ) : (
              <div className={`rounded-2xl border px-4 py-3 text-xs leading-relaxed ${darkMode ? 'border-amber-900/30 bg-amber-950/20 text-amber-300' : 'border-amber-200/60 bg-amber-50 text-amber-800'}`}>
                No hay coordenadas para navegar. Consulta la dirección o contacta al cliente.
              </div>
            )}
          </div>
        </div>

        {/* ── CONTENIDO DEL PEDIDO ── */}
        <button
          type="button"
          onClick={() => { triggerHaptic([30]); setShowOrderContents(true); }}
          className={`mt-3 flex min-h-[68px] w-full items-center gap-3 rounded-[24px] border px-4 py-3 text-left shadow-[0_4px_24px_rgba(0,0,0,0.015)] transition active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${cardBg} ${cardBorder}`}
        >
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-300' : 'bg-red-50 text-red-700'}`} aria-hidden="true">
            <Package className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-sm font-extrabold ${textPrimary}`}>Ver contenido del pedido</span>
            <span className={`mt-0.5 block text-xs ${textSecondary}`}>
              {currentItemCount > 0
                ? `${currentItemCount} ${currentItemCount === 1 ? 'producto' : 'productos'} · Revisa qué lleva esta entrega`
                : 'Consulta los productos de esta entrega'}
            </span>
          </span>
          <span className={`text-lg ${textTertiary}`} aria-hidden="true">›</span>
        </button>

        {/* ── MAPA DE NAVEGACIÓN IN-APP (lazy: no gasta datos hasta activarlo) ── */}
        {Boolean(addressObj.latitude && addressObj.longitude) && (
          <div className={`mt-3 overflow-hidden rounded-[28px] border shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBorder}`}>
            {!mapEnabled ? (
              <button
                type="button"
                onClick={toggleMap}
                className={`flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${cardBg}`}
              >
                <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-400' : 'bg-red-50 text-red-600'}`}>
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 6.75 3 9v11.25l6-2.25m0-11.25 6 2.25m-6-2.25V20.25m6-11.25 6-2.25V18l-6 2.25m0-11.25V20.25" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1"><span className={`block text-sm font-bold ${textPrimary}`}>Ver mapa del recorrido</span><span className={`mt-0.5 block text-xs ${textSecondary}`}>Consulta la ruta en la app</span></span>
                <span className={`text-lg ${textTertiary}`} aria-hidden="true">›</span>
              </button>
            ) : (
              <>
                <div className={`flex items-center justify-between px-4 pt-3 ${cardBg}`}>
                  <p className={`text-[10px] font-black uppercase tracking-widest ${textSecondary}`}>
                    {currentTicket.restaurant.latitude && currentTicket.restaurant.longitude ? 'Ruta del restaurante al domicilio' : 'Ubicación del domicilio'}
                  </p>
                  <button
                    type="button"
                    onClick={toggleMap}
                    aria-label="Ocultar mapa"
                    className={`flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-bold transition active:scale-90 ${
                      darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-600'
                    }`}
                  >
                    ✕
                  </button>
                </div>
                <DeliveryRouteMap
                  origin={
                    currentTicket.restaurant.latitude && currentTicket.restaurant.longitude
                      ? {
                          lat: currentTicket.restaurant.latitude,
                          lng: currentTicket.restaurant.longitude,
                          label: currentTicket.restaurant.name,
                          kind: 'restaurant',
                        }
                      : null
                  }
                  destination={{
                    lat: addressObj.latitude,
                    lng: addressObj.longitude,
                    label: addressText,
                    kind: 'delivery',
                  }}
                  userPos={driverPos}
                  height={220}
                />
              </>
            )}
          </div>
        )}

        {/* ── ALERTA DE PAGO ── */}
        <div className={`mt-3 rounded-[24px] border px-4 py-4 ${
          isCash
            ? darkMode ? 'bg-amber-950/20 border-amber-900/30' : 'bg-amber-50 border-amber-200/50'
            : darkMode ? 'bg-emerald-950/20 border-emerald-900/30' : 'bg-emerald-50 border-emerald-200/50'
        }`}>
          <div className="flex items-center justify-between">
            <div>
              <p className={`text-[10px] font-black uppercase tracking-widest ${isCash ? (darkMode ? 'text-amber-400' : 'text-amber-700') : (darkMode ? 'text-emerald-400' : 'text-emerald-700')}`}>
                {isCash ? 'Cobrar en efectivo' : 'Pagado con tarjeta'}
              </p>
              <p className={`text-xl font-extrabold tracking-tight mt-1 ${isCash ? (darkMode ? 'text-amber-300' : 'text-amber-950') : (darkMode ? 'text-emerald-300' : 'text-emerald-950')}`}>
                ${currentTicket.totalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
              </p>
            </div>
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${isCash ? (darkMode ? 'bg-amber-400/10 text-amber-300' : 'bg-amber-100 text-amber-700') : (darkMode ? 'bg-emerald-400/10 text-emerald-300' : 'bg-emerald-100 text-emerald-700')}`}>
              {isCash ? <Banknote className="h-5 w-5" aria-hidden="true" /> : <CreditCard className="h-5 w-5" aria-hidden="true" />}
            </span>
          </div>
        </div>

        {/* ── BOTÓN LLEGUÉ ── */}
        {!ownDeliveryAwaitingPickup && <div className={`mt-3 rounded-[24px] border p-3 ${cardBg} ${cardBorder}`}>
          {llegueError && (
            <div className={`rounded-xl px-4 py-3 mb-3 text-xs font-semibold flex items-center gap-2 border ${
              darkMode ? 'bg-red-950/20 border-red-900/30 text-red-400' : 'bg-red-50 border-red-200/50 text-red-600'
            }`}>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className="w-4 h-4 shrink-0">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
              </svg>
              <span>{llegueError}</span>
            </div>
          )}

          {currentArrived ? (
            <div className={`flex items-center gap-2 justify-center py-2.5 text-xs font-black uppercase tracking-wider ${
              darkMode ? 'text-emerald-400' : 'text-emerald-700'
            }`}>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="3" stroke="currentColor" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
              </svg>
              <span>Llegada notificada</span>
            </div>
          ) : currentTicket.isSupportDelivery && currentPickedUp && currentTicket.status === 'PICKED_UP' ? (
            <button
              type="button"
              disabled={notifying}
              onClick={openGpsConsent}
              className={`w-full flex items-center justify-center gap-2 rounded-2xl py-3.5 text-xs font-bold transition-all active:scale-95 active-scale disabled:opacity-50 border shadow-sm ${
                darkMode 
                  ? 'bg-red-400/10 text-red-300 border border-red-400/20 hover:bg-red-400/20'
                  : 'bg-white text-red-700 border border-red-300 hover:bg-red-50'
              }`}
            >
              {notifying ? (
                <>
                  <div className={`h-4 w-4 animate-spin rounded-full border-2 ${darkMode ? 'border-red-300/40 border-t-red-300' : 'border-red-400/30 border-t-red-500'}`} />
                  <span>Iniciando entrega…</span>
                </>
              ) : (
                <>
                  <span className="text-sm">🚀</span>
                  <span>Iniciar entrega</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled={notifying}
              onClick={handleLlegue}
              className="flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-red-700 px-4 text-sm font-bold text-white shadow-[0_10px_22px_-12px_rgba(185,28,28,0.9)] transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {notifying ? (
                <>
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden="true" />
                  <span>Notificando llegada…</span>
                </>
              ) : (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor" className="h-[18px] w-[18px]" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />
                  </svg>
                  <span>Notificar mi llegada</span>
                </>
              )}
            </button>
          )}
        </div>}

        {/* ── CONFIRMAR ENTREGA + PIN ── */}
        {!ownDeliveryAwaitingPickup && currentArrived && <div className={`mt-3 rounded-[24px] border p-3 ${cardBg} ${cardBorder}`}>
          <form onSubmit={handleDeliver} className="space-y-4">
            {error && (
              <div className={`rounded-xl px-4 py-3 text-xs font-semibold text-center flex items-center justify-center gap-2 border ${
                darkMode ? 'bg-red-950/20 border-red-900/30 text-red-400' : 'bg-red-50 border-red-200/50 text-red-600'
              }`}>
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2.5" stroke="currentColor" className="w-4 h-4 shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
                </svg>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || accountBusy}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-red-700 py-4 text-white shadow-[0_10px_22px_-12px_rgba(185,28,28,0.9)] transition hover:bg-red-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            >
              {submitting ? (
                <>
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  <span className="text-sm font-black uppercase tracking-wider">Confirmando…</span>
                </>
              ) : (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="3" stroke="currentColor" className="w-5 h-5 drop-shadow-sm">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                  </svg>
                  <span className="text-sm font-black uppercase tracking-wider drop-shadow-sm">Confirmar Entrega</span>
                </>
              )}
            </button>
          </form>
        </div>}

        {/* ── SOPORTE / RESTAURANTE ── */}
        <div className={`mt-3 rounded-[28px] border p-5 flex items-center justify-between gap-3 shadow-[0_4px_24px_rgba(0,0,0,0.015)] ${cardBg} ${cardBorder}`}>
          <div className="min-w-0">
            <p className={`text-[10px] font-black uppercase tracking-widest ${textTertiary}`}>{currentTicket.restaurant.businessType && currentTicket.restaurant.businessType !== 'RESTAURANT' ? 'Tienda' : 'Restaurante'}</p>
            <p className={`text-sm font-bold truncate mt-1 ${textPrimary}`}>{currentTicket.restaurant.name}</p>
            <p className={`text-[10px] mt-0.5 ${textTertiary}`}>{currentTicket.dailyCounter != null ? `Pedido #${String(currentTicket.dailyCounter).padStart(2, '0')}` : 'Número de pedido no disponible'}</p>
          </div>
          <a
            href={`tel:${currentTicket.restaurant.phone}`}
            onClick={() => triggerHaptic([30])}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-all active:scale-90 border shadow-sm ${
              darkMode 
                ? 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800' 
                : 'bg-white border-black/[0.06] text-neutral-700 hover:bg-neutral-50'
            }`}
            aria-label={`Llamar ${currentTicket.restaurant.businessType && currentTicket.restaurant.businessType !== 'RESTAURANT' ? 'a la tienda' : 'al restaurante'}`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
              <path fillRule="evenodd" d="M1.5 4.5a3 3 0 0 1 3-3h1.372c.86 0 1.61.586 1.819 1.42l1.105 4.423a1.875 1.875 0 0 1-.694 1.955l-1.293.97a15.216 15.216 0 0 0 5.58 5.58l.97-1.293a1.875 1.875 0 0 1 1.955-.694l4.423 1.105c.834.209 1.42.959 1.42 1.82V19.5a3 3 0 0 1-3 3h-2.25C8.552 22.5 1.5 15.448 1.5 6.75V4.5Z" clipRule="evenodd" />
            </svg>
          </a>
        </div>
        </div>

        {/* ── MODAL CONFIRMACIÓN DE ENTREGA / COBRO ── */}
        {showConfirmModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]" role="dialog" aria-modal="true" aria-labelledby="delivery-confirm-title" aria-describedby="delivery-confirm-description">
            <style dangerouslySetInnerHTML={{ __html: `
              @keyframes modalFadeIn {
                from { opacity: 0; }
                to { opacity: 1; }
              }
              @keyframes modalScaleUp {
                from { transform: scale(0.96); opacity: 0; }
                to { transform: scale(1); opacity: 1; }
              }
              .animate-modal-fade-in {
                animation: modalFadeIn 0.2s ease-out forwards;
              }
              .animate-modal-scale-up {
                animation: modalScaleUp 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
              }
            `}} />

            {/* Backdrop */}
            <div 
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px] animate-modal-fade-in"
              onClick={() => { 
                if (submitting) return;
                triggerHaptic([10]); 
                setPin('');
                setShowConfirmModal(false); 
                if (modalOpenedFromDashboard) {
                  setSelectedToken(null);
                  setModalOpenedFromDashboard(false);
                }
              }}
            />
            
            {/* Modal Card */}
            <div 
              className={`relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-[28px] border p-5 shadow-2xl motion-safe:animate-modal-scale-up sm:p-6 ${cardBg} ${cardBorder}`}
            >
              <div className="text-center">
                <div aria-hidden="true" className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-400' : 'bg-red-50 text-red-600'}`}>
                  {isCash ? <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="7" width="18" height="11" rx="2" /><path d="M6 4h12M7 12h.01M17 12h.01" /><circle cx="12" cy="12.5" r="2" /></svg> : <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3 10h18M7 15h3" /></svg>}
                </div>
                <h3 id="delivery-confirm-title" className={`mt-3 text-xl font-extrabold tracking-tight ${textPrimary}`}>
                  {isCash ? 'Confirmar entrega y cobro' : 'Confirmar entrega'}
                </h3>
                
              <p id="delivery-confirm-description" className={`mt-1.5 text-sm leading-5 ${textSecondary}`}>
                  {isCash 
                    ? 'Confirma que entregaste el pedido y recibiste el efectivo.'
                    : 'Confirma que entregaste el pedido al cliente.'
                  }
                </p>

                {/* Bloque de cobro integrado estilo alerta del reparto */}
                <div className={`mt-4 rounded-2xl border px-4 py-4 ${
                  isCash
                    ? (darkMode ? 'bg-amber-950/20 border-amber-900/30' : 'bg-amber-50 border-amber-200/50')
                    : (darkMode ? 'bg-emerald-950/20 border-emerald-900/30' : 'bg-emerald-50 border-emerald-200/50')
                }`}>
                  <p className={`text-[10px] font-bold uppercase tracking-wider ${
                    isCash 
                      ? (darkMode ? 'text-amber-400' : 'text-amber-700') 
                      : (darkMode ? 'text-emerald-400' : 'text-emerald-700')
                  }`}>
                    {isCash ? 'Monto en efectivo' : 'Pagado con tarjeta'}
                  </p>
                  <p className={`text-3xl font-extrabold tracking-tight mt-1 ${
                    isCash 
                      ? (darkMode ? 'text-amber-300' : 'text-amber-950') 
                      : (darkMode ? 'text-emerald-300' : 'text-emerald-950')
                  }`}>
                    ${currentTicket.totalAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                  </p>
                </div>
                {isCash && !accountMode && <p className={`mt-3 text-xs ${textSecondary}`}>Prueba local: el registro de efectivo es ficticio.</p>}
                {!isCash && (currentTicket.isOwnDelivery || currentTicket.handoverPin) && (
                  <div className="mt-4 text-left">
                    <label htmlFor="delivery-confirm-pin" className={`block text-sm font-bold ${textPrimary}`}>PIN de entrega</label>
                    <p className={`mt-1 text-xs ${textSecondary}`}>Pide al cliente su PIN de 4 dígitos.</p>
                    <input id="delivery-confirm-pin" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={4} value={pin} onChange={(event) => { const value = event.target.value.replace(/\D/g, ''); setPin(value); if (value.length === 4) triggerHaptic([20]); }} placeholder="• • • •" className={`mt-2 w-full rounded-2xl border px-4 py-3 text-center text-2xl font-black tracking-[0.5em] focus:outline-none focus:ring-2 focus:ring-red-400/50 ${darkMode ? 'border-zinc-700 bg-zinc-950 text-white placeholder:text-zinc-600' : 'border-neutral-200 bg-neutral-50 text-neutral-900 placeholder:text-neutral-300'}`} />
                  </div>
                )}
                {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
              </div>

              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={submitting || accountBusy || (accountMode && !currentArrived) || (!isCash && !!(currentTicket.isOwnDelivery || currentTicket.handoverPin) && !/^\d{4}$/.test(pin))}
                  onClick={executeDeliver}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-700 px-4 py-3 text-sm font-bold text-white shadow-[0_10px_22px_-12px_rgba(185,28,28,0.9)] transition hover:bg-red-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                >
                  {submitting ? (
                    <>
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      <span>Confirmando…</span>
                    </>
                  ) : (
                    <>
                      <span>{isCash ? 'Confirmar entrega y cobro' : 'Confirmar entrega'}</span>
                    </>
                  )}
                </button>
                
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => { 
                    triggerHaptic([10]); 
                    setPin('');
                    setShowConfirmModal(false); 
                    if (modalOpenedFromDashboard) {
                      setSelectedToken(null);
                      setModalOpenedFromDashboard(false);
                    }
                  }}
                  className={`min-h-12 w-full rounded-2xl border px-4 py-3 text-sm font-bold transition active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
                    darkMode 
                      ? 'border-zinc-800 text-zinc-300 bg-zinc-900/40 hover:bg-zinc-800' 
                      : 'border-neutral-200 text-neutral-600 bg-neutral-50 hover:bg-neutral-100'
                  }`}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        )}

      </main>

      {showOrderContents && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-black/60 px-4 py-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="driver-order-contents-title" aria-describedby="driver-order-contents-description" onClick={() => setShowOrderContents(false)}>
          <div className={`relative flex max-h-[min(86dvh,720px)] w-full max-w-md flex-col overflow-hidden rounded-[28px] border shadow-2xl ${darkMode ? 'border-zinc-700 bg-zinc-900 text-white' : 'border-black/5 bg-white text-neutral-900'}`} onClick={event => event.stopPropagation()}>
            <div className={`shrink-0 border-b px-5 pb-4 pt-5 ${darkMode ? 'border-zinc-800' : 'border-neutral-100'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${darkMode ? 'bg-red-400/10 text-red-300' : 'bg-red-50 text-red-700'}`} aria-hidden="true">
                    <Package className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className={`text-[10px] font-extrabold uppercase tracking-[0.16em] ${darkMode ? 'text-red-400' : 'text-red-600'}`}>Contenido del pedido</p>
                    <h2 id="driver-order-contents-title" className={`mt-1 text-lg font-black tracking-tight ${textPrimary}`}>
                      {currentTicket.dailyCounter != null ? `Pedido #${String(currentTicket.dailyCounter).padStart(2, '0')}` : `Pedido ${currentTicket.orderReference.slice(-6)}`}
                    </h2>
                    <p id="driver-order-contents-description" className={`mt-1 text-xs ${textSecondary}`}>
                      Para {fullCustomerName(currentTicket.customer)} · {currentItemCount} {currentItemCount === 1 ? 'producto' : 'productos'}
                    </p>
                  </div>
                </div>
                <button type="button" autoFocus onClick={() => setShowOrderContents(false)} aria-label="Cerrar contenido del pedido" className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 ${darkMode ? 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'}`}>
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-1">
              {currentTicket.items?.length ? currentTicket.items.map((item, index) => (
                <div key={item.id || `${item.product?.name || 'item'}-${index}`} className={`flex items-start gap-3.5 border-b py-4 last:border-0 ${darkMode ? 'border-zinc-800' : 'border-neutral-100'}`}>
                  <div className="relative shrink-0">
                    <span className={`relative grid h-16 w-16 place-items-center overflow-hidden rounded-2xl ${darkMode ? 'bg-zinc-800 text-zinc-600' : 'bg-neutral-100 text-neutral-400'}`}>
                      <Package className="h-6 w-6" aria-hidden="true" />
                      {item.product?.image && (
                        <img
                          src={item.product.image}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          className="absolute inset-0 h-full w-full object-cover"
                          onError={event => { event.currentTarget.style.display = 'none'; }}
                        />
                      )}
                    </span>
                    <span aria-label={`Cantidad: ${item.quantity}`} className={`absolute -bottom-1.5 -right-1.5 grid h-6 min-w-6 place-items-center rounded-full border-2 px-1.5 text-[11px] font-black leading-none shadow-sm ${darkMode ? 'border-zinc-900 bg-red-600 text-white' : 'border-white bg-red-700 text-white'}`}>
                      ×{item.quantity}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <p className={`break-words text-sm font-extrabold leading-snug ${textPrimary}`}>{item.product?.name || 'Producto'}</p>
                    {item.weightG ? <p className={`mt-0.5 text-xs ${textSecondary}`}>{item.weightG} g</p> : null}
                    {item.options?.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.options.map((option, optionIndex) => (
                          <span key={`${option.name}-${optionIndex}`} className={`rounded-lg px-2 py-1 text-[11px] font-semibold leading-tight ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-neutral-100 text-neutral-600'}`}>
                            {option.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {item.specialInstructions && (
                      <p className={`mt-2 rounded-xl border px-2.5 py-2 text-xs font-medium leading-relaxed ${darkMode ? 'border-amber-900/40 bg-amber-950/25 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
                        Nota: {item.specialInstructions}
                      </p>
                    )}
                  </div>
                </div>
              )) : (
                <p className={`my-4 rounded-2xl border border-dashed px-4 py-6 text-center text-sm ${darkMode ? 'border-zinc-700 text-zinc-300' : 'border-neutral-200 text-neutral-500'}`}>
                  No hay productos disponibles para este pedido.
                </p>
              )}
            </div>
            <div className={`shrink-0 border-t p-4 ${darkMode ? 'border-zinc-800' : 'border-neutral-100'}`}>
              <button type="button" onClick={() => setShowOrderContents(false)} className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-red-700 px-4 text-sm font-bold text-white transition hover:bg-red-800 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {navOpenFor === 'delivery' && addressObj.latitude && addressObj.longitude && (
        <DriverTurnByTurnOverlay
          destination={{
            lat: addressObj.latitude,
            lng: addressObj.longitude,
            label: `${addressObj.street} ${addressObj.number}, ${addressObj.neighborhood}, ${addressObj.city}`,
            emoji: '🏠',
          }}
          initialDriverPos={driverPos}
          dark={darkMode}
          onExit={() => setNavOpenFor(null)}
        />
      )}
    </div>
  );
}
