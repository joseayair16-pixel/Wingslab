'use client';

import { useEffect, useRef, useState } from 'react';
import { WingsLabLoadingContent } from './WingsLabLoading';

type Phase = 'visible' | 'fading' | 'gone';

const MIN_VISIBLE_MS = 1000;
const FADE_MS = 200;
// Si el menú no avisa (API lento o caído), el splash no debe retener al usuario
// más de la cuenta: con 3.5 s ya se ve el estado de carga/error de la app.
const SAFETY_TIMEOUT_MS = 3500;

declare global {
  interface Window {
    /** Marca que React ya hidrató; la usa el guardián inline del layout. */
    __wingslabHydrated?: boolean;
  }
}

/** Pantalla de carga oficial WingsLab: rojo corporativo + logotipo blanco + spinner. */
export default function SplashScreen() {
  const [phase, setPhase] = useState<Phase>('visible');
  const [isDelivery, setIsDelivery] = useState(false);
  const startedAt = useRef<number | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    setIsDelivery(
      window.location.pathname === '/reparto' ||
      window.location.pathname.startsWith('/reparto/') ||
      (window.location.port === '3104' && ['127.0.0.1', 'localhost'].includes(window.location.hostname))
    );
    startedAt.current = Date.now();
    // Avisa al guardián inline del layout que React ya está vivo: a partir de
    // aquí el splash se retira por sí solo y nunca debe forzarse una recarga.
    window.__wingslabHydrated = true;
    try {
      window.sessionStorage.removeItem('wingslab.splash-reload');
    } catch {
      // sessionStorage puede no estar disponible (modo privado/iframe).
    }
    // Fondo neutro desde el primer frame (blanco en claro, oscuro en dark).
    document.documentElement.classList.add('wl-booting');

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const elapsed = Date.now() - (startedAt.current ?? Date.now());
      const wait = Math.max(0, MIN_VISIBLE_MS - elapsed);
      timers.current.push(window.setTimeout(() => setPhase('fading'), wait));
    };

    const onReady = () => finish();
    window.addEventListener('wingslab:app-ready', onReady);
    // Si el menú tarda o falla, el propio Storefront avisa; este timeout evita
    // que la pantalla quede bloqueada para siempre ante un error inesperado.
    timers.current.push(window.setTimeout(finish, SAFETY_TIMEOUT_MS));

    return () => {
      window.removeEventListener('wingslab:app-ready', onReady);
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
  }, []);

  useEffect(() => {
    if (phase !== 'fading') return;
    const timer = window.setTimeout(() => {
      document.documentElement.classList.remove('wl-booting');
      setPhase('gone');
    }, FADE_MS);
    timers.current.push(timer);
    return () => clearTimeout(timer);
  }, [phase]);

  if (phase === 'gone') return null;

  return (
    <div
      aria-hidden="true"
      data-testid="wl-splash"
      className={`wl-splash ${phase === 'fading' ? 'is-fading' : ''}`}
    >
      <WingsLabLoadingContent label={isDelivery ? 'Reparto' : undefined} />
    </div>
  );
}
