'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bell, Check, ShieldCheck, Smartphone, X } from 'lucide-react';
import { readStoredSession } from '@sadel/shared';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { PushActivationButton } from './PushActivationButton';
import {
  clearCustomerPushPromptSnooze,
  isCustomerPushPromptPath,
  readCustomerPushPromptSnooze,
  shouldShowCustomerPushPrompt,
  snoozeCustomerPushPrompt,
} from '../lib/pushPrompt';

const STORAGE_KEY = 'sadel.customer';

type CustomerSessionState = { userId: string | null; hasSession: boolean };

function readCustomerSession(): CustomerSessionState {
  try {
    const session = readStoredSession(STORAGE_KEY);
    return {
      userId: session.user?.id ?? null,
      hasSession: Boolean(session.token) && session.user?.role === 'CUSTOMER',
    };
  } catch {
    return { userId: null, hasSession: false };
  }
}

function hasBlockingDialog(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector(
    '[role="dialog"][aria-modal="true"]:not([data-wl-push-prompt]), dialog[open], [data-order-overlay="open"]',
  ));
}

export function CustomerPushPrompt() {
  const pathname = usePathname();
  const {
    isSubscribed, ready, pushSupportIssue, needsIosInstall, permissionDenied, subscribe, refresh,
  } = usePushNotifications();
  const [session, setSession] = useState<CustomerSessionState>({ userId: null, hasSession: false });
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  const [open, setOpen] = useState(false);
  const [orderRequest, setOrderRequest] = useState(0);
  const orderRequestRef = useRef(false);
  const previousUserRef = useRef<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);

  const dismiss = useCallback(() => {
    if (session.userId) {
      const until = snoozeCustomerPushPrompt(window.sessionStorage, session.userId);
      setSnoozedUntil(until);
    }
    orderRequestRef.current = false;
    setOpen(false);
  }, [session.userId]);

  // Sesión de cliente: solo cuentas CUSTOMER autenticadas reciben el recordatorio.
  useEffect(() => {
    const syncSession = () => {
      const next = readCustomerSession();
      setSession(prev => prev.userId === next.userId && prev.hasSession === next.hasSession ? prev : next);
    };
    syncSession();
    window.addEventListener('sadel:session-changed', syncSession);
    window.addEventListener('sadel:token-refreshed', syncSession);
    window.addEventListener('storage', syncSession);
    return () => {
      window.removeEventListener('sadel:session-changed', syncSession);
      window.removeEventListener('sadel:token-refreshed', syncSession);
      window.removeEventListener('storage', syncSession);
    };
  }, []);

  useEffect(() => {
    if (!session.hasSession) {
      previousUserRef.current = null;
      setOpen(false);
      setSnoozedUntil(0);
      return;
    }
    if (previousUserRef.current === session.userId) return;
    previousUserRef.current = session.userId;
    setOpen(false);
    setSnoozedUntil(session.userId
      ? readCustomerPushPromptSnooze(window.sessionStorage, session.userId)
      : 0);
  }, [session]);

  // Al activarse, limpiar el “Más tarde” para que una desactivación futura
  // vuelva a mostrar el recordatorio de inmediato.
  useEffect(() => {
    if (!isSubscribed) return;
    clearCustomerPushPromptSnooze(typeof window !== 'undefined' ? window.sessionStorage : null);
    setSnoozedUntil(0);
    orderRequestRef.current = false;
    setOpen(false);
  }, [isSubscribed]);

  // Recordatorio explícito tras crear un pedido.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason;
      if (reason !== 'order') return;
      if (!readCustomerSession().hasSession) return;
      orderRequestRef.current = true;
      setOrderRequest(value => value + 1);
    };
    window.addEventListener('sadel:open-push-prompt', onOpen);
    return () => window.removeEventListener('sadel:open-push-prompt', onOpen);
  }, []);

  // Reintentar cuando termina el “Más tarde”.
  useEffect(() => {
    if (snoozedUntil <= Date.now()) return;
    const timer = window.setTimeout(() => setOrderRequest(value => value + 1), snoozedUntil - Date.now() + 60);
    return () => window.clearTimeout(timer);
  }, [snoozedUntil]);

  // Volver de ajustes/otra pestaña debe reevaluar el permiso y abrir si sigue inactivo.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setOrderRequest(value => value + 1);
        refresh();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  // Si el permiso quedó bloqueado, al concederlo en ajustes del navegador la
  // comprobación periódica lo detecta y cierra el modal sin recargar.
  useEffect(() => {
    if (!open || !permissionDenied) return;
    const timer = window.setInterval(() => {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') refresh();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, permissionDenied, refresh]);

  const eligible = session.hasSession && session.userId !== null && ready && !isSubscribed &&
    !pushSupportIssue && isCustomerPushPromptPath(pathname);

  useEffect(() => {
    if (!eligible || open || !session.userId) return;
    const bypassSnooze = orderRequestRef.current;
    const now = Date.now();
    const storedSnooze = readCustomerPushPromptSnooze(window.sessionStorage, session.userId, now);
    const effectiveSnooze = storedSnooze > 0 ? storedSnooze : snoozedUntil;
    if (!bypassSnooze && !shouldShowCustomerPushPrompt({
      hasCustomerSession: true,
      ready,
      subscribed: isSubscribed,
      supported: !pushSupportIssue,
      pathname,
      blockedByOtherDialog: false,
      snoozedUntil: effectiveSnooze,
      now,
    })) return;

    let cancelled = false;
    const tryOpen = () => {
      if (cancelled || hasBlockingDialog()) return;
      if (orderRequestRef.current) orderRequestRef.current = false;
      setOpen(true);
    };
    const first = window.setTimeout(tryOpen, bypassSnooze ? 350 : 900);
    const retry = window.setInterval(tryOpen, 1600);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(retry);
    };
  }, [eligible, open, session.userId, isSubscribed, pathname, pushSupportIssue, ready, snoozedUntil, orderRequest]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') || []);
    focusables()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus?.();
    };
  }, [open, dismiss]);

  if (!open) return null;

  const blocked = permissionDenied;
  const installFirst = needsIosInstall;
  const title = installFirst
    ? 'Instala WingsLab para recibir avisos'
    : blocked
      ? 'Tus notificaciones están bloqueadas'
      : 'Activa tus notificaciones';
  const description = installFirst
    ? 'En iPhone y iPad los avisos solo funcionan desde la app instalada en la pantalla de inicio.'
    : blocked
      ? 'Abre el candado o los ajustes del sitio en tu navegador, permite las notificaciones para WingsLab y vuelve a esta pantalla.'
      : 'Te avisaremos en este dispositivo cuando tu pedido avance, salga a reparto y tengas promociones. Así no tienes que estar recargando la página.';

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-neutral-950/60 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <section
        ref={dialogRef}
        data-wl-push-prompt="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wl-customer-push-title"
        aria-describedby="wl-customer-push-description"
        className="relative w-full overflow-hidden rounded-t-[30px] border border-black/5 bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-neutral-950 shadow-[0_28px_90px_rgba(0,0,0,0.32)] dark:border-neutral-700 dark:bg-neutral-900 dark:text-white sm:max-w-md sm:rounded-[30px] sm:pb-6"
      >
        <button
          type="button"
          aria-label="Cerrar"
          onClick={dismiss}
          className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700 active:scale-95 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#fcebea] text-[#bb0a0e] dark:bg-red-950/50 dark:text-red-300">
          {installFirst
            ? <Smartphone className="h-8 w-8" strokeWidth={1.7} aria-hidden="true" />
            : <Bell className="h-8 w-8" strokeWidth={1.7} aria-hidden="true" />}
        </div>
        <h2 id="wl-customer-push-title" className="mt-4 text-center text-xl font-black tracking-tight">
          {title}
        </h2>
        <p id="wl-customer-push-description" className="mt-2 text-center text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
          {description}
        </p>

        {!blocked && !installFirst && (
          <ul className="mx-auto mt-4 grid max-w-xs gap-2.5 text-sm text-neutral-600 dark:text-neutral-300">
            {['Estado de tu pedido en tiempo real', 'Aviso cuando tu repartidor salga', 'Ofertas y promociones de WingsLab'].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                </span>
                {item}
              </li>
            ))}
          </ul>
        )}

        {blocked && (
          <ol className="mx-auto mt-4 grid max-w-xs gap-2 rounded-2xl bg-neutral-50 p-3.5 text-left text-xs leading-relaxed text-neutral-600 dark:bg-neutral-800/70 dark:text-neutral-300">
            <li>1. Toca el candado o los ajustes del sitio en tu navegador.</li>
            <li>2. Permite las notificaciones para WingsLab.</li>
            <li>3. Vuelve aquí; lo detectaremos automáticamente.</li>
          </ol>
        )}

        {installFirst && (
          <div className="mx-auto mt-4 max-w-xs rounded-2xl bg-neutral-50 p-3.5 text-center text-xs leading-relaxed text-neutral-600 dark:bg-neutral-800/70 dark:text-neutral-300">
            Toca <strong>Compartir</strong> → <strong>Añadir a pantalla de inicio</strong> y abre WingsLab desde su icono.
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2.5">
          {!blocked && !installFirst && (
            <PushActivationButton
              activate={() => subscribe()}
              onActivated={() => { if (session.userId) clearCustomerPushPromptSnooze(window.sessionStorage); setOpen(false); }}
              className="w-full rounded-2xl bg-[#bb0a0e] px-4 py-3.5 text-sm font-bold text-white shadow-[0_10px_24px_-8px_rgba(187,10,14,0.7)] transition hover:bg-[#94070b] active:scale-[0.98] disabled:opacity-60 dark:bg-red-700 dark:hover:bg-red-800"
            />
          )}
          <button
            type="button"
            onClick={dismiss}
            className="w-full rounded-2xl px-4 py-3 text-sm font-semibold text-neutral-500 transition hover:bg-neutral-100 active:scale-[0.98] dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            {blocked || installFirst ? 'Entendido' : 'Más tarde'}
          </button>
        </div>
        <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] leading-relaxed text-neutral-400 dark:text-neutral-500">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Puedes desactivarlas cuando quieras desde Cuenta → Notificaciones.
        </p>
      </section>
    </div>
  );
}
