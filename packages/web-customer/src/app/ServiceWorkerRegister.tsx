'use client';

import { useEffect, useState } from 'react';
import { isNativePlatform } from '../lib/native';

export default function ServiceWorkerRegister() {
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    // La APK nativa carga la app remota; el service worker de la PWA no debe
    // interceptar ni retener versiones viejas dentro del WebView.
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || isNativePlatform()) return;

    let registration: ServiceWorkerRegistration | null = null;

    const handleUpdateFound = () => {
      const newWorker = registration?.installing;
      if (!newWorker) return;

      newWorker.addEventListener('statechange', () => {
        // Hay una versión vieja controlando la página y una nueva ya instalada.
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          setUpdateAvailable(true);
        }
      });
    };

    const checkForUpdates = () => {
      registration?.update().catch(() => {});
    };

    // Si un Service Worker nuevo toma el control (skipWaiting + clients.claim),
    // recarga la página para que sirva los assets de la versión nueva de inmediato.
    const handleControllerChange = () => {
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    // En el origen dedicado de reparto el mismo worker debe quedar acotado a
    // `/reparto` (ruta canónica sin barra final). Así controla `/reparto` y
    // `/reparto/...`, coincide con el manifest de RepartoWL y no interfiere con
    // el resto del host.
    const driverOrigin = process.env.NEXT_PUBLIC_DRIVER_URL;
    const isDedicatedDriverOrigin = Boolean(driverOrigin && window.location.origin === driverOrigin);
    const registerOptions: RegistrationOptions = { updateViaCache: 'none' };
    if (isDedicatedDriverOrigin) registerOptions.scope = '/reparto';
    const registerWorker = async (): Promise<ServiceWorkerRegistration> => {
      if (isDedicatedDriverOrigin) {
        // Limpia el registro antiguo con alcance `/reparto/` para que
        // `navigator.serviceWorker.ready` use el alcance canónico.
        const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
        await Promise.all(registrations
          .filter((item) => new URL(item.scope).pathname === '/reparto/')
          .map((item) => item.unregister().catch(() => false)));
      }
      return navigator.serviceWorker.register('/sw.js', registerOptions);
    };
    void registerWorker()
      .then((reg) => {
        registration = reg;
        reg.addEventListener('updatefound', handleUpdateFound);
      })
      .catch(() => {});

    // En PWAs instaladas iOS no siempre se detecta el update al abrir; se verifica
    // cada vez que la app vuelve a primer plano.
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkForUpdates();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      registration?.removeEventListener('updatefound', handleUpdateFound);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  if (!updateAvailable) return null;

  return (
    <div className="fixed inset-x-0 top-0 z-[9999] flex items-center justify-center gap-3 bg-emerald-600 px-4 py-3 text-sm font-medium text-white shadow-lg">
      <span>Nueva versión disponible.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="font-semibold underline"
      >
        Actualizar ahora
      </button>
    </div>
  );
}
