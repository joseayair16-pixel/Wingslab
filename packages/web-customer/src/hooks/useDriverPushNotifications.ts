import { useCallback, useEffect, useRef, useState } from 'react';
import { DriverAuthError, ensureDriverSession, readDriverSession, sameDriverSession } from '../lib/driver-session';

const API_URL = '/api';
const RECONCILE_TIMEOUT_MS = 15000;

type NotificationPermissionState = 'default' | 'granted' | 'denied';

let cachedVapidKey: string | null = null;
let vapidKeyPromise: Promise<string> | null = null;

function getSupportIssue(): string | null {
  if (typeof window === 'undefined') return 'No disponible.';
  if (!window.isSecureContext) return 'Necesitas una conexión segura para activar las notificaciones.';
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return 'Este navegador no soporta notificaciones push.';
  }
  return null;
}

async function fetchVapidKey(): Promise<string> {
  if (cachedVapidKey) return cachedVapidKey;
  if (vapidKeyPromise) return vapidKeyPromise;
  vapidKeyPromise = (async () => {
    try {
      const response = await fetch(`${API_URL}/notifications/vapid-key`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      });
      const payload = await response.json();
      if (!response.ok || payload?.configured !== true || typeof payload.publicKey !== 'string' || !payload.publicKey) {
        throw new Error('Las notificaciones push no están disponibles en este momento.');
      }
      cachedVapidKey = payload.publicKey as string;
      return cachedVapidKey;
    } catch (error) {
      vapidKeyPromise = null;
      throw error;
    }
  })();
  return vapidKeyPromise;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

function subscriptionUsesVapidKey(subscription: PushSubscription, publicKey: string): boolean {
  try {
    const options = subscription.options as PushSubscriptionOptions & { applicationServerKey?: ArrayBuffer | null };
    const current = options.applicationServerKey;
    if (!current) return true;
    const expected = urlBase64ToUint8Array(publicKey);
    const actual = new Uint8Array(current);
    if (actual.length !== expected.length) return false;
    for (let i = 0; i < actual.length; i += 1) {
      if (actual[i] !== expected[i]) return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function postDriverSubscription(subscription: PushSubscription, token: string): Promise<Response> {
  const keys = subscription.toJSON().keys;
  if (!keys?.p256dh || !keys.auth) throw new Error('La suscripción de este dispositivo no es válida.');
  return fetch(`${API_URL}/notifications/subscribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ endpoint: subscription.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }),
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  });
}

async function registerDriverSubscription(subscription: PushSubscription): Promise<void> {
  let session = readDriverSession(localStorage);
  if (!session) throw new Error('Inicia sesión como repartidor para activar las notificaciones.');
  session = await ensureDriverSession(localStorage, session);
  let response = await postDriverSubscription(subscription, session.token);
  if (response.status === 401) {
    const latest = readDriverSession(localStorage);
    if (!latest) throw new Error('La sesión expiró. Inicia sesión de nuevo.');
    session = sameDriverSession(latest, session)
      ? await ensureDriverSession(localStorage, latest, true)
      : await ensureDriverSession(localStorage, latest);
    response = await postDriverSubscription(subscription, session.token);
  }
  let payload: any = null;
  try { payload = await response.json(); } catch { /* respuesta no JSON */ }
  if (!response.ok || payload?.success !== true || typeof payload?.bindingId !== 'string' || !payload.bindingId) {
    throw new Error(payload?.error?.message || 'No se pudo activar el aviso de nuevos pedidos.');
  }
}

export function useDriverPushNotifications(enabled = true) {
  const [supported, setSupported] = useState(false);
  const [supportIssue, setSupportIssue] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermissionState>('default');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Promise<boolean> | null>(null);

  const reconcile = useCallback(async (askPermission = false): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    const issue = getSupportIssue();
    if (issue || !readDriverSession(localStorage)) {
      if (mountedRef.current) setIsSubscribed(false);
      return false;
    }
    if (inFlightRef.current) return inFlightRef.current;
    const task = (async () => {
      let currentPermission: NotificationPermission = Notification.permission;
      if (currentPermission === 'default' && askPermission) currentPermission = await Notification.requestPermission();
      if (mountedRef.current) setPermission(currentPermission === 'granted' ? 'granted' : currentPermission === 'denied' ? 'denied' : 'default');
      if (currentPermission !== 'granted') {
        if (currentPermission === 'denied') throw new Error('Las notificaciones están bloqueadas en este navegador. Actívalas desde sus ajustes.');
        if (askPermission) throw new Error('Permiso de notificación no concedido.');
        if (mountedRef.current) setIsSubscribed(false);
        return false;
      }
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>(resolve => window.setTimeout(() => resolve(null), RECONCILE_TIMEOUT_MS)),
      ]);
      if (!registration?.active) throw new Error('La aplicación todavía no está lista para activar las notificaciones.');
      const publicKey = await fetchVapidKey();
      let subscription = await registration.pushManager.getSubscription();
      if (subscription && !subscriptionUsesVapidKey(subscription, publicKey)) {
        try { await subscription.unsubscribe(); } catch { /* noop */ }
        subscription = null;
      }
      if (!subscription) {
        try {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          });
        } catch (subscribeError: any) {
          if (subscribeError?.name !== 'InvalidStateError') throw subscribeError;
          const stale = await registration.pushManager.getSubscription();
          if (stale) { try { await stale.unsubscribe(); } catch { /* noop */ } }
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          });
        }
      }
      if (!subscription) throw new Error('No se pudo crear la suscripción de notificaciones.');
      await registerDriverSubscription(subscription);
      if (mountedRef.current) {
        setIsSubscribed(true);
        setError('');
      }
      return true;
    })();
    inFlightRef.current = task;
    try {
      return await task;
    } catch (cause) {
      if (mountedRef.current) {
        if (typeof Notification !== 'undefined') {
          setPermission(Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'default');
        }
        setIsSubscribed(false);
        const message = cause instanceof DriverAuthError
          ? 'Tu sesión de repartidor cambió. Vuelve a iniciar sesión para activar los avisos.'
          : cause instanceof Error ? cause.message : 'No se pudieron activar las notificaciones.';
        if (askPermission || Notification.permission === 'granted') setError(message);
      }
      throw cause;
    } finally {
      inFlightRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const issue = getSupportIssue();
    setSupportIssue(issue);
    setSupported(!issue);
    if (issue || typeof Notification === 'undefined') return;
    setPermission(Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'default');
    const sync = () => {
      if (document.visibilityState !== 'visible' || typeof Notification === 'undefined') return;
      const currentPermission = Notification.permission === 'granted' ? 'granted' : Notification.permission === 'denied' ? 'denied' : 'default';
      setPermission(currentPermission);
      if (currentPermission === 'granted' && readDriverSession(localStorage)) {
        void reconcile(false).catch(() => {});
      } else if (currentPermission !== 'granted') {
        setIsSubscribed(false);
      }
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== 'wingslab_driver_account_session') return;
      if (!readDriverSession(localStorage)) {
        setIsSubscribed(false);
        return;
      }
      sync();
    };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    window.addEventListener('pageshow', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [enabled, reconcile]);

  const subscribe = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await reconcile(true);
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : 'No se pudieron activar las notificaciones.');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [reconcile]);

  return { supported, supportIssue, permission, isSubscribed, busy, error, subscribe };
}
