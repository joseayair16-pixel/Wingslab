import { useState, useEffect, useCallback, useRef } from 'react';
import {
  waitForNativeBridge,
  saveStoredPushEndpoint,
  finishPushRegistration,
  readStoredSession,
  requestJson,
} from '@sadel/shared';
import { getSubscriptionSecrets } from '../lib/subscriptionSecrets';
import {
  getNativePushPermissionState,
  isNativePlatform,
  readNativeFcmToken,
  registerNativePush,
  requestNativePushPermission,
} from '../lib/native';
import { saveSubscriptionSecrets } from '../lib/subscriptionSecrets';
import { isAppleMobileBrowser } from '../lib/pushPlatform';


const API_URL = '/api';
const STORAGE_KEY = 'sadel.customer';
const RECONCILE_RETRY_MS = 60_000;
const PUSH_STATUS_EVENT = 'sadel:push-status';

let cachedVapidKey: string | null = null;
let vapidKeyPromise: Promise<string> | null = null;

async function fetchVapidKey(): Promise<string> {
  if (cachedVapidKey) return cachedVapidKey;
  if (vapidKeyPromise) return vapidKeyPromise;

  vapidKeyPromise = (async () => {
    try {
      const res = await fetch(`${API_URL}/notifications/vapid-key`, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || data?.configured !== true || typeof data.publicKey !== 'string' || !data.publicKey) {
        throw new Error('Las notificaciones push no están disponibles en este momento.');
      }
      cachedVapidKey = data.publicKey as string;
      return cachedVapidKey;
    } catch (err) {
      vapidKeyPromise = null;
      throw err;
    }
  })();

  return vapidKeyPromise;
}

export async function canOfferCustomerWebPush(): Promise<boolean> {
  if (!window.isSecureContext || isNativePlatform() || getPushSupportIssue() || needsIosPwaInstall() || !('PushManager' in window)) return false;
  if (Notification.permission === 'denied') return false;
  try {
    await fetchVapidKey();
    const registration = await navigator.serviceWorker.getRegistration();
    return Boolean(registration?.active);
  } catch {
    return false;
  }
}

function isIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return isAppleMobileBrowser(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);
}

// Web Push en iOS solo existe desde 16.4. Esto devuelve el motivo de no soporte,
// o null si las notificaciones push sí están disponibles en este dispositivo.
function getPushSupportIssue(): string | null {
  if (typeof window === 'undefined') return null;
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    return 'Este navegador no soporta notificaciones push.';
  }
  if (!isIosDevice()) return null;

  const match = /OS (\d+)(?:[_.](\d+))?/.exec(navigator.userAgent);
  if (!match) return null;
  const major = parseInt(match[1], 10);
  const minor = match[2] ? parseInt(match[2], 10) : 0;
  if (major > 16 || (major === 16 && minor >= 4)) return null;
  return 'Tu iPhone necesita iOS 16.4 o superior para recibir notificaciones. Actualiza iOS e inténtalo de nuevo.';
}

function isPwaInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia('(display-mode: standalone)').matches) return true;
  return (navigator as any).standalone === true;
}

// En iOS, Web Push SOLO existe si la PWA está instalada en la pantalla de
// inicio (aunque sea iOS 16.4+, en Safari navegador no hay pushManager).
// Si falta la instalación, no hay que intentar suscribir: hay que guiar.
function needsIosPwaInstall(): boolean {
  if (!isIosDevice()) return false;
  // A browser that exposes PushManager can attempt registration directly;
  // do not block a capable desktop browser because of an ambiguous UA.
  if ('PushManager' in window) return false;
  const match = /OS (\d+)(?:[_.](\d+))?/.exec(navigator.userAgent);
  if (match && (Number(match[1]) < 16 || (Number(match[1]) === 16 && Number(match[2] || 0) < 4))) return false;
  return !isPwaInstalled();
}

export const usePushNotifications = () => {
  const [isSubscribed, setIsSubscribed] = useState(false);
  // `ready` evita mostrar el modal de activación mientras se reconcilia la
  // suscripción real (permiso concedido + registro en backend) al abrir/login.
  const [ready, setReady] = useState(false);
  // Estado (no valor en render) para evitar mismatch de hidratación: en SSR es null,
  // y se calcula del lado del cliente tras montar.
  const [pushSupportIssue, setPushSupportIssue] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  // iOS con Web Push soportado pero PWA sin instalar: suscribir fallaría en
  // silencio; la UI debe guiar a instalar en vez de intentar.
  const [needsIosInstall, setNeedsIosInstall] = useState(false);

  const mountedRef = useRef(true);
  const reconcileInFlightRef = useRef<Promise<boolean> | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  const applySubscribed = useCallback((value: boolean) => {
    if (mountedRef.current) setIsSubscribed(value);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PUSH_STATUS_EVENT, { detail: { subscribed: value } }));
    }
  }, []);

  useEffect(() => {
    const onStatus = (event: Event) => {
      const next = (event as CustomEvent<{ subscribed?: boolean }>).detail?.subscribed;
      if (typeof next === 'boolean' && mountedRef.current) setIsSubscribed(next);
    };
    window.addEventListener(PUSH_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(PUSH_STATUS_EVENT, onStatus);
  }, []);

  // Dentro del WebView de la app nativa NO existe web-push (service worker /
  // pushManager): las notificaciones van por FCM nativo. Este flag corta todo
  // el flujo web-push para no registrar suscripciones duplicadas en el mismo
  // dispositivo (FCM + web-push al mismo usuario).
  const isNative = typeof window !== 'undefined' && isNativePlatform();

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const scheduleReconcileRetry = useCallback((reconcile: () => Promise<unknown>) => {
    if (typeof window === 'undefined' || retryTimerRef.current !== null) return;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      if (!mountedRef.current || isNativePlatform() || Notification.permission !== 'granted') return;
      if (!readStoredSession(STORAGE_KEY).token) return;
      void reconcile().catch(() => {});
    }, RECONCILE_RETRY_MS);
  }, []);

  const persistSecrets = useCallback(async (token?: string | null, endpointOverride?: string | null) => {
    if (typeof window === 'undefined') return;
    const nextToken = token || readStoredSession(STORAGE_KEY).token;
    if (!nextToken) return;
    // Si la sesión se cerró o cambió mientras se preparaba la suscripción,
    // no restaurar secretos de una cuenta que ya no está activa.
    if (readStoredSession(STORAGE_KEY).token !== nextToken) return;
    try {
      const vapidKey = await fetchVapidKey();
      if (readStoredSession(STORAGE_KEY).token !== nextToken) return;
      const existing = await getSubscriptionSecrets();
      const endpoint = endpointOverride
        || (existing && existing.token === nextToken ? existing.endpoint : undefined)
        || window.localStorage.getItem(`${STORAGE_KEY}.push_endpoint`) || undefined;
      if (readStoredSession(STORAGE_KEY).token !== nextToken) return;
      await saveSubscriptionSecrets({ token: nextToken, vapidKey, ...(endpoint ? { endpoint } : {}) });
    } catch {
      // El fallo al persistir no debe romper la suscripción principal.
    }
  }, []);

  /**
   * Reconcilia la suscripción Web Push real del navegador con el backend.
   * No pide permiso: solo actúa cuando el permiso ya está concedido. Se usa al
   * montar, al volver a primer plano, al recuperar conexión, tras refresh de
   * token y tras login/cambio de sesión. Si el permiso está concedido pero no
   * existe suscripción (p. ej. se limpió), la crea automáticamente.
   */
  const reconcileWebPush = useCallback(async (tokenOverride?: string): Promise<boolean> => {
    if (typeof window === 'undefined' || isNativePlatform() || !('serviceWorker' in navigator) || !('Notification' in window)) return false;
    const session = readStoredSession(STORAGE_KEY);
    const token = tokenOverride || session.token || '';
    if (!token || Notification.permission !== 'granted' || getPushSupportIssue() || needsIosPwaInstall()) {
      applySubscribed(false);
      return false;
    }

    if (reconcileInFlightRef.current) return reconcileInFlightRef.current;
    const task = (async () => {
      try {
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<null>(resolve => window.setTimeout(() => resolve(null), 6000)),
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

        // Guardar token/VAPID/endpoint ANTES de reportar al backend: si el POST
        // falla (red o 401), el service worker ya puede reintentar la
        // suscripción y rotarla en segundo plano sin perder la sesión.
        await persistSecrets(token, subscription.endpoint);
        await sendSubscriptionToBackend(subscription, token, persistSecrets);
        clearRetryTimer();
        if (mountedRef.current) setPermissionDenied(false);
        applySubscribed(true);
        return true;
      } catch (error) {
        if (mountedRef.current && 'Notification' in window) {
          setPermissionDenied(Notification.permission === 'denied');
        }
        applySubscribed(false);
        if (typeof window !== 'undefined' && readStoredSession(STORAGE_KEY).token && Notification.permission === 'granted') {
          // Sin tokenOverride: si la sesión rotó mientras tanto, el reintento
          // debe usar la sesión vigente, no la credencial anterior.
          scheduleReconcileRetry(() => reconcileWebPush());
        }
        if (process.env.NODE_ENV !== 'production') {
          console.error('Error al reconciliar notificaciones push:', error);
        }
        throw error;
      } finally {
        reconcileInFlightRef.current = null;
      }
    })();

    reconcileInFlightRef.current = task;
    return task;
  }, [applySubscribed, clearRetryTimer, persistSecrets, scheduleReconcileRetry]);

  const silentReconcile = useCallback(async (tokenOverride?: string) => {
    if (mountedRef.current) setReady(false);
    try {
      await reconcileWebPush(tokenOverride);
    } catch {
      // El estado queda en `isSubscribed=false` y el modal ofrece reintentar.
    } finally {
      if (mountedRef.current) setReady(true);
    }
  }, [reconcileWebPush]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearRetryTimer();
    };
  }, [clearRetryTimer]);

  useEffect(() => {
    // El bridge de Capacitor se inyecta en el WebView y puede llegar DESPUÉS
    // del montaje. Sin esperar, la app decide "soy web" y se suscribe por
    // web-push dentro del APK: el token FCM nunca se registra y Android no
    // recibe nada. Se espera al bridge (con límite) antes de decidir canal.
    let cancelled = false;

    const detectNative = async () => {
      // Consultar el permiso nativo sin mostrar el diálogo (FCM). Se distingue
      // denegado permanente (guiar a ajustes) de aún-no-preguntado (invitar):
      // colapsarlo todo a "no concedido" prometía activaciones imposibles.
      try {
        const state = await getNativePushPermissionState();
        if (cancelled) return;
        setPermissionDenied(state === 'denied');
        applySubscribed(state === 'granted' && Boolean(readNativeFcmToken()));
      } catch {
        if (cancelled) return;
        applySubscribed(false);
      } finally {
        if (!cancelled) setReady(true);
      }
    };

    const detectWeb = async () => {
      const supportIssue = getPushSupportIssue();
      const needsInstall = needsIosPwaInstall();
      setPushSupportIssue(supportIssue);
      setNeedsIosInstall(needsInstall);
      if (typeof window === 'undefined' || !('Notification' in window)) {
        // Sin API no hay permiso que evaluar (pushSupportIssue ya lo cubre).
        applySubscribed(false);
        setReady(true);
        return;
      }
      setPermissionDenied(Notification.permission === 'denied');
      const token = readStoredSession(STORAGE_KEY).token;
      if (Notification.permission === 'granted' && token && !supportIssue && !needsInstall) {
        await silentReconcile();
        return;
      }
      applySubscribed(false);
      setReady(true);
    };

    const sync = () => {
      if (cancelled) return;
      if (isNativePlatform()) void detectNative();
      else void detectWeb();
    };

    void waitForNativeBridge({ isReady: () => isNativePlatform() }).then((bridgeReady) => {
      if (cancelled) return;
      if (bridgeReady || isNativePlatform()) void detectNative();
      else void detectWeb();
    });

    const onVisible = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      sync();
    };
    const onOnline = () => { if (!cancelled && !isNativePlatform()) sync(); };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && !cancelled && !isNativePlatform()) sync();
    };
    const onSessionChanged = () => { if (!cancelled) sync(); };
    const onPushReconcile = () => { if (!cancelled) sync(); };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    window.addEventListener('sadel:session-changed', onSessionChanged);
    window.addEventListener('sadel:push-reconcile', onPushReconcile);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('sadel:session-changed', onSessionChanged);
      window.removeEventListener('sadel:push-reconcile', onPushReconcile);
    };
  }, [applySubscribed, silentReconcile]);

  const subscribe = useCallback(async (tokenOverride?: string) => {
    try {
      if (typeof window === 'undefined') {
        return;
      }

      if (isNativePlatform()) {
        // App nativa: pedir permiso FCM y registrar el token en el backend.
        const perm = await requestNativePushPermission();
        if (perm !== 'granted') {
          setPermissionDenied(perm === 'denied');
          throw new Error('Permiso de notificación no concedido');
        }

        const token = tokenOverride || readStoredSession(STORAGE_KEY).token || '';
        const result = await registerNativePush(API_URL, token);
        if (result.ok) {
          setPermissionDenied(false);
          applySubscribed(true);
          return;
        }
        throw new Error(
          result.reason === 'NOT_SUPPORTED'
            ? 'Este dispositivo no soporta notificaciones nativas.'
            : 'No se pudo registrar el token de notificaciones en el servidor.',
        );
      }

      // Apple y Chrome exigen que el primer permiso se pida desde un gesto del
      // usuario. Si este método se llama sin gesto (p. ej. al cargar la página),
      // el permiso 'default' se ignora en silencio y la suscripción nunca ocurre.
      const supportIssue = getPushSupportIssue();
      if (supportIssue || !('PushManager' in window)) {
        throw new Error(supportIssue || 'Este navegador no soporta notificaciones push.');
      }

      if (needsIosPwaInstall()) {
        throw new Error(
          'En iPhone las notificaciones solo llegan a la app instalada: toca Compartir y elige "Añadir a pantalla de inicio", luego ábrela desde tu pantalla de inicio.'
        );
      }

      if (Notification.permission === 'default') {
        await Notification.requestPermission();
      }
      if (Notification.permission !== 'granted') {
        setPermissionDenied(Notification.permission === 'denied');
        throw new Error('Permite las notificaciones en los ajustes del navegador para activar los avisos.');
      }

      const subscribed = await reconcileWebPush(tokenOverride);
      if (!subscribed) throw new Error('No se pudieron activar las notificaciones en este dispositivo.');
    } catch (error: any) {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermissionDenied(Notification.permission === 'denied');
      }
      if (error?.message !== 'Permiso de notificación no concedido') {
        if (process.env.NODE_ENV !== 'production') {
          console.error('Error al suscribirse a notificaciones:', error);
        }
      }
      throw error;
    }
  }, [applySubscribed, reconcileWebPush]);

  // Cuando el navegador rota la suscripción push (pushsubscriptionchange), el service
  // worker nos avisa para volver a suscribirnos con un endpoint nuevo. El permiso ya
  // fue concedido antes, así que esto no requiere gesto del usuario.
  useEffect(() => {
    if (isNative) return;
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGED' &&
          !isNativePlatform() && window.Notification?.permission === 'granted' &&
          readStoredSession(STORAGE_KEY).token) {
        void silentReconcile();
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [isNative, silentReconcile]);

  // Un refresh silencioso del JWT cambia la credencial con la que el service
  // worker reportaría una rotación de suscripción. Actualizamos los secretos y
  // reconciliamos la suscripción con el token nuevo.
  useEffect(() => {
    if (isNative) return;
    const onTokenRefreshed = (event: Event) => {
      const nextToken = (event as CustomEvent<string>).detail;
      if (!nextToken || typeof window === 'undefined') return;
      void (async () => {
        await persistSecrets(nextToken);
        if (window.Notification?.permission === 'granted' &&
            readStoredSession(STORAGE_KEY).token === nextToken) {
          await silentReconcile(nextToken);
        }
      })();
    };
    window.addEventListener('sadel:token-refreshed', onTokenRefreshed);
    return () => window.removeEventListener('sadel:token-refreshed', onTokenRefreshed);
  }, [isNative, persistSecrets, silentReconcile]);

  const refresh = useCallback(() => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('sadel:push-reconcile'));
  }, []);

  return { isSubscribed, ready, pushSupportIssue, needsIosInstall, permissionDenied, subscribe, refresh };
};

function subscriptionUsesVapidKey(subscription: PushSubscription, publicKey: string): boolean {
  try {
    const options = subscription.options as PushSubscriptionOptions & { applicationServerKey?: ArrayBuffer | null };
    const currentKey = options.applicationServerKey;
    if (!currentKey) return true;
    const expected = urlBase64ToUint8Array(publicKey);
    const actual = new Uint8Array(currentKey);
    if (actual.length !== expected.length) return false;
    for (let index = 0; index < actual.length; index += 1) {
      if (actual[index] !== expected[index]) return false;
    }
    return true;
  } catch {
    return true;
  }
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function sendSubscriptionToBackend(
  subscription: PushSubscription,
  tokenOverride?: string,
  persistSecrets?: (token?: string | null, endpoint?: string | null) => Promise<void>,
) {
  const keys = subscription.toJSON().keys;
  if (!keys?.p256dh || !keys.auth) throw new Error('La suscripción de este dispositivo no es válida.');

  const token = tokenOverride || (typeof window !== 'undefined' ? readStoredSession(STORAGE_KEY).token : '');
  if (!token) throw new Error('Inicia sesión para activar las notificaciones.');
  const sessionId = typeof window !== 'undefined' ? window.localStorage.getItem(`${STORAGE_KEY}.sessionId`) : null;

  // requestJson renueva el access token ante un 401 usando el refresh
  // coordinado de la app; así una suscripción no se pierde por un JWT vencido.
  const result = await requestJson<{ success: boolean; bindingId?: string; data?: { bindingId?: string } }>({
    apiBase: API_URL,
    path: '/notifications/subscribe',
    token,
    options: {
      method: 'POST',
      body: JSON.stringify({
        endpoint: subscription.endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      }),
    },
    timeoutMs: 8000,
    retry: { attempts: 2, backoffMs: 600 },
  });

  // El backend responde { success, message, bindingId } en la raíz; se conserva
  // compatibilidad por si alguna versión lo anida en data.
  const bindingId = result?.bindingId ?? result?.data?.bindingId;
  if (typeof bindingId !== 'string' || !bindingId) {
    throw new Error('El servidor no confirmó la suscripción de notificaciones.');
  }
  const launchToken = typeof window !== 'undefined' ? readStoredSession(STORAGE_KEY).token : '';
  if (!launchToken) throw new Error('Inicia sesión para activar las notificaciones.');
  const isSessionCurrent = () => {
    if (typeof window === 'undefined') return false;
    const currentToken = readStoredSession(STORAGE_KEY).token;
    const currentSession = window.localStorage.getItem(`${STORAGE_KEY}.sessionId`);
    return Boolean(currentToken) && (sessionId ? currentSession === sessionId : currentToken === launchToken);
  };
  if (!await finishPushRegistration({
    apiBase: API_URL, prefix: STORAGE_KEY, kind: 'web', identifier: subscription.endpoint,
    authToken: launchToken, bindingId, isSessionCurrent,
  })) {
    throw new Error('La sesión cambió durante el registro de notificaciones.');
  }
  saveStoredPushEndpoint(STORAGE_KEY, subscription.endpoint);
  if (persistSecrets) await persistSecrets(launchToken, subscription.endpoint);
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.ready.then(registration => {
      registration.active?.postMessage({ type: 'CLEAR_PENDING_SUBSCRIPTION', endpoint: subscription.endpoint });
    }).catch(() => {});
  }
}
