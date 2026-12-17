'use client';
import { BellRing, X } from 'lucide-react';

import { useEffect, useRef, useState } from 'react';

import { getNativePushPermissionState, isNativePlatform, nativeOpenBatterySettings, readNativeFcmToken } from '../lib/native';
import {
  readPushPromptAcknowledgment,
  savePushPromptAcknowledgment,
  shouldShowPushPrompt,
  type PushPermissionState,
  type PushPromptAcknowledgment,
} from '../lib/push-prompt-preference';

type EnableStatus = 'DENIED' | 'BLOCKED' | 'V2_DISABLED' | 'INSECURE' | 'NOT_SUPPORTED' | 'VAPID_NOT_CONFIGURED' | 'SUBSCRIBE_FAILED' | 'UNKNOWN';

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

const REASON_MESSAGES: Record<EnableStatus, string> = {
  DENIED: 'Rechazaste el permiso de notificaciones. Actívalo en los ajustes del navegador para no perder pedidos.',
  BLOCKED: 'Notificaciones bloqueadas en este sitio. Actívalas en los ajustes del navegador.',
  V2_DISABLED: 'El registro push aún no está habilitado para esta sesión. Contacta a soporte.',
  INSECURE: 'Estás entrando por HTTP. Abre el panel con https:// para poder activar las notificaciones.',
  NOT_SUPPORTED: 'Este navegador no soporta notificaciones push.',
  VAPID_NOT_CONFIGURED: 'Las notificaciones del servidor no están configuradas. Contacta al soporte de WingsLab.',
  SUBSCRIBE_FAILED: 'No se pudo completar la activación. Revisa tu conexión e inténtalo de nuevo.',
  UNKNOWN: 'Ocurrió un error al activar las notificaciones. Inténtalo de nuevo.',
};

export default function PushEnableBanner({ visible, onEnable }: Props) {
  const [permission, setPermission] = useState<PushPermissionState>('default');
  const [subscribed, setSubscribed] = useState(false);
  const [acknowledged, setAcknowledged] = useState<PushPromptAcknowledgment | null>(null);
  const [busy, setBusy] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const insecureContext = typeof window !== 'undefined' && typeof window.isSecureContext === 'boolean' && !window.isSecureContext;
  const iosTooOld = getIosTooOld();
  const shouldShow = shouldShowPushPrompt({
    visible,
    initialized,
    subscribed,
    permission,
    acknowledged,
    insecureContext,
    iosTooOld,
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (shouldShow && !dialog.open) dialog.showModal();
    if (!shouldShow && dialog.open) dialog.close();
  }, [shouldShow]);

  // Estado de permiso/suscripción. La invitación se muestra una sola vez:
  // si el permiso ya está concedido/denegado o el usuario ya respondió, no se repite.
  useEffect(() => {
    let cancelled = false;

    const refresh = () => {
      let storedAck = readPushPromptAcknowledgment();
      const recordAccepted = () => {
        if (!storedAck) {
          savePushPromptAcknowledgment('accepted');
          storedAck = 'accepted';
        }
        if (!cancelled) setAcknowledged(storedAck);
      };

      if (isNativePlatform()) {
        void getNativePushPermissionState()
          .then((state) => {
            if (cancelled) return;
            if (state === 'granted') {
              setPermission('granted');
              if (readNativeFcmToken()) {
                setSubscribed(true);
                recordAccepted();
              } else {
                // Permiso nativo concedido; el registro FCM se reconcilia en segundo plano.
                setSubscribed(false);
                recordAccepted();
              }
            } else if (state === 'prompt') {
              setPermission('default');
              setSubscribed(false);
              setAcknowledged(storedAck);
            } else if (state === 'denied') {
              setPermission('denied');
              setSubscribed(false);
              setAcknowledged(storedAck);
            } else {
              setPermission('unsupported');
              setSubscribed(false);
              setAcknowledged(storedAck);
            }
          })
          .catch(() => {
            // Fallo temporal del bridge: deja una acción recuperable en vez de
            // asumir permiso denegado.
            if (cancelled) return;
            setPermission('default');
            setSubscribed(false);
            setAcknowledged(storedAck);
          })
          .finally(() => {
            if (!cancelled) setInitialized(true);
          });
        return;
      }

      if (typeof window === 'undefined' || !('Notification' in window)) {
        setPermission('unsupported');
        setSubscribed(false);
        setAcknowledged(storedAck);
        setInitialized(true);
        return;
      }

      const current = Notification.permission;
      setPermission(current);
      if (current === 'granted') recordAccepted();
      else setAcknowledged(storedAck);

      if (!('serviceWorker' in navigator)) {
        setSubscribed(false);
        setInitialized(true);
        return;
      }

      // `ready` can remain pending indefinitely when registration failed or
      // the worker is not active yet. Do not let that prevent initialization.
      navigator.serviceWorker.getRegistration()
        .then((reg) => reg?.pushManager.getSubscription() ?? null)
        .then((sub) => {
          if (cancelled) return;
          setSubscribed(!!sub);
          if (sub) recordAccepted();
        })
        .catch(() => {
          if (!cancelled) setSubscribed(false);
        })
        .finally(() => {
          if (!cancelled) setInitialized(true);
        });
    };

    refresh();

    // Re-evaluar al volver a primer plano (Android no dispara eventos de permiso).
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [visible]);

  const dismiss = () => {
    if (busy) return;
    savePushPromptAcknowledgment('dismissed');
    setAcknowledged('dismissed');
    setErrorMessage(null);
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
        <p className="mb-1 text-xs font-bold uppercase tracking-widest text-red-600 dark:text-red-300">WingsLab · Restaurante</p>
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
                      savePushPromptAcknowledgment('accepted');
                      setAcknowledged('accepted');
                    } else if (isNativePlatform() && result.reason === 'DENIED') {
                      // En la APK el diálogo del sistema ya no apareció (denegado
                      // permanente): la única vía es Ajustes del sistema.
                      setPermission('denied');
                      setErrorMessage('El permiso quedó bloqueado. Actívalo en: Ajustes → Aplicaciones → WingsLab → Notificaciones, y vuelve a entrar.');
                    } else if (result.reason === 'DENIED' || result.reason === 'BLOCKED') {
                      // El usuario rechazó o bloqueó el permiso: no volver a insistir.
                      setPermission('denied');
                      savePushPromptAcknowledgment('dismissed');
                      setAcknowledged('dismissed');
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
