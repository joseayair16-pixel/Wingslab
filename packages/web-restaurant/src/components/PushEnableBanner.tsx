'use client';
import { BellRing, X } from 'lucide-react';

import { useEffect, useRef, useState } from 'react';

import { getNativePushPermissionState, isNativePlatform, nativeOpenBatterySettings, readNativeFcmToken } from '../lib/native';

type EnableStatus = 'DENIED' | 'BLOCKED' | 'INSECURE' | 'NOT_SUPPORTED' | 'VAPID_NOT_CONFIGURED' | 'SUBSCRIBE_FAILED' | 'UNKNOWN';

type EnableResult =
  | { ok: true }
  | { ok: false; reason: EnableStatus };

type Props = {
  visible: boolean;
  onEnable: () => Promise<EnableResult>;
};

function isIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  const iOS = /iPhone|iPad|iPod/i.test(ua);
  const iPadOS13 = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return iOS || iPadOS13;
}

function getIosTooOld(): boolean {
  if (!isIosDevice()) return false;
  const match = /OS (\d+)(?:[_.](\d+))?/.exec(navigator.userAgent);
  if (!match) return false;
  const major = parseInt(match[1], 10);
  const minor = match[2] ? parseInt(match[2], 10) : 0;
  return !(major > 16 || (major === 16 && minor >= 4));
}

const STORAGE_KEY = 'wingslab-push-banner-dismissed';

const REASON_MESSAGES: Record<EnableStatus, string> = {
  DENIED: 'Rechazaste el permiso de notificaciones. Actívalo en los ajustes del navegador para no perder pedidos.',
  BLOCKED: 'Notificaciones bloqueadas en este sitio. Actívalas en los ajustes del navegador.',
  INSECURE: 'Estás entrando por HTTP. Abre el panel con https:// para poder activar las notificaciones.',
  NOT_SUPPORTED: 'Este navegador no soporta notificaciones push.',
  VAPID_NOT_CONFIGURED: 'Las notificaciones del servidor no están configuradas. Contacta al soporte de wingslab.',
  SUBSCRIBE_FAILED: 'No se pudo completar la suscripción. Inténtalo de nuevo en unos segundos.',
  UNKNOWN: 'Ocurrió un error al activar las notificaciones. Inténtalo de nuevo.',
};

export default function PushEnableBanner({ visible, onEnable }: Props) {
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [subscribed, setSubscribed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const shouldShow = visible && initialized && !dismissed && !subscribed;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (shouldShow && !dialog.open) dialog.showModal();
    if (!shouldShow && dialog.open) dialog.close();
  }, [shouldShow]);

  // Estado de permiso/suscripción + listener de rotación de suscripción del SW
  useEffect(() => {
    const refresh = () => {
      // App nativa (Capacitor): el push es FCM, no hay suscripción web. Si el
      // permiso nativo ya está concedido, la app ya está activa: se oculta el
      // banner en vez de volver a pedir activación en cada entrada.
      // Se distingue "aún no preguntado" (prompt → botón Activar con el diálogo
      // del sistema) de "denegado permanente" (denied → instrucciones de Ajustes,
      // porque Android ya no vuelve a mostrar el diálogo).
      if (isNativePlatform()) {
        void getNativePushPermissionState()
          .then((state) => {
            if (state === 'granted' && !!readNativeFcmToken()) {
              setPermission('granted');
              setSubscribed(true);
            } else if (state === 'granted') {
              // El permiso de Android no prueba que FCM esté registrado en el
              // servidor. Mantén visible la activación hasta tener token local.
              setPermission('granted');
              setSubscribed(false);
            } else if (state === 'prompt') {
              setPermission('default');
              setSubscribed(false);
            } else {
              setPermission('denied');
              setSubscribed(false);
            }
          })
          .catch(() => {
            // Fallo temporal del bridge no equivale a permiso denegado: deja
            // una acción recuperable en vez de mandar al usuario a Settings.
            setPermission('default');
            setSubscribed(false);
          })
          .finally(() => setInitialized(true));
        return;
      }

      if (typeof window === 'undefined' || !('Notification' in window)) {
        setPermission('denied');
        setInitialized(true);
        return;
      }

      setPermission(Notification.permission);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.ready
          .then((reg) => reg.pushManager.getSubscription())
          .then((sub) => setSubscribed(!!sub))
          .catch(() => {})
          .finally(() => setInitialized(true));
      } else {
        setInitialized(true);
      }
    };

    refresh();

    // El descarte del banner expira a las 24h: si el restaurante cerró el banner
    // sin activar, se le vuelve a ofrecer en lugar de quedar sin notificaciones
    // para siempre (en Android es común perdérselo tras instalar la PWA).
    const dismissedAtRaw = window.localStorage.getItem(STORAGE_KEY);
    if (dismissedAtRaw) {
      const dismissedAt = parseInt(dismissedAtRaw, 10);
      const isExpired = !Number.isFinite(dismissedAt) || Date.now() - dismissedAt > 24 * 60 * 60 * 1000;
      if (isExpired) {
        setDismissed(false);
      } else {
        setDismissed(true);
      }
    }

    const onMessage = (event: MessageEvent) => {
      // El navegador rotó la suscripción push: re-suscribir con un endpoint nuevo
      if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        void (async () => {
          const result = await onEnable();
          if (result.ok) setSubscribed(true);
        })();
      }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);

    // Re-evaluar al volver a primer plano (Android no dispara eventos de permiso).
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      navigator.serviceWorker?.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const insecureContext = typeof window !== 'undefined' && window.isSecureContext === false;

  const iosTooOld = getIosTooOld();
  const dismiss = () => {
    if (busy) return;
    window.localStorage.setItem(STORAGE_KEY, String(Date.now()));
    setDismissed(true);
  };

  return (
    <dialog ref={dialogRef} onCancel={(event) => { event.preventDefault(); dismiss(); }}
      aria-labelledby="push-modal-title" aria-describedby="push-modal-description"
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white">
      <div className="relative p-6 sm:p-7">
        <button type="button" onClick={dismiss} disabled={busy} aria-label="Cerrar"
          className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full text-neutral-500 hover:bg-neutral-100 dark:hover:bg-zinc-800">
          <X className="h-5 w-5" />
        </button>
        <div className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300">
          <BellRing className="h-7 w-7" aria-hidden="true" />
        </div>
        <p className="mb-1 text-xs font-bold uppercase tracking-widest text-red-600 dark:text-red-300">Wingslabs · Restaurante</p>
        <h2 id="push-modal-title" className="text-xl font-bold tracking-tight">Entérate de cada pedido</h2>
        <p id="push-modal-description" className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-zinc-300">
          Activa las notificaciones para recibir avisos de pedidos en este dispositivo. Puedes cambiar el permiso cuando quieras en los ajustes del navegador.
        </p>
        {permission === 'denied' && <p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {isNativePlatform() ? 'Las notificaciones están bloqueadas. Actívalas en los ajustes de la aplicación.' : 'Las notificaciones están bloqueadas. Actívalas en los permisos de este sitio en tu navegador.'}
        </p>}
        {insecureContext && (
          <p className="mt-4 text-sm text-amber-700 dark:text-amber-200">
            Abre el panel con HTTPS para activar las notificaciones.
          </p>
        )}
        {iosTooOld && <p className="mt-4 text-sm text-amber-700 dark:text-amber-200">Tu iPhone necesita iOS 16.4 o posterior para recibir notificaciones.</p>}
        {errorMessage && <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{errorMessage}</p>}
          <div className="mt-6 flex flex-col gap-2">
            {isNativePlatform() && (
              <button
                type="button"
                onClick={() => nativeOpenBatterySettings()}
                className="min-h-11 rounded-xl border border-neutral-200 px-4 text-sm font-semibold dark:border-zinc-700"
              >
                🔋 Batería
              </button>
            )}
            {!iosTooOld && permission !== 'denied' && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setErrorMessage(null);
                  try {
                    const result = await onEnable();
                    if (result.ok) {
                      setSubscribed(true);
                    } else if (isNativePlatform() && result.reason === 'DENIED') {
                      // En la APK el diálogo del sistema ya no apareció (denegado
                      // permanente): la única vía es Ajustes del sistema.
                       setErrorMessage('El permiso quedó bloqueado. Actívalo en: Ajustes → Aplicaciones → wingslab → Notificaciones, y vuelve a entrar.');
                    } else {
                      setErrorMessage(REASON_MESSAGES[result.reason]);
                    }
                  } catch {
                    setErrorMessage(REASON_MESSAGES.UNKNOWN);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="min-h-12 rounded-xl bg-red-600 px-4 text-sm font-bold text-white transition hover:bg-red-700 disabled:opacity-60"
              >
                {busy ? 'Activando...' : 'Activar notificaciones'}
              </button>
            )}
            <button
              type="button"
              onClick={dismiss}
              disabled={busy}
              className="min-h-11 rounded-xl text-sm font-semibold text-neutral-600 hover:bg-neutral-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Ahora no
            </button>
          </div>
      </div>
    </dialog>
  );
}
