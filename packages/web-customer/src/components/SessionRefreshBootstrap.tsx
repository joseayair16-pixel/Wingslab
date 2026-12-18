'use client';

import { forceSessionExpired, readStoredSession, setDefaultRefreshConfig } from '@sadel/shared';
import { useEffect } from 'react';
import { isNativePlatform } from '../lib/native';

const storageKey = 'sadel.customer';

// Se evalúa al importar el layout, antes de cualquier efecto de página: toda la
// app (incluida /cuenta abierta en frío) renueva el access token de forma
// transparente. Antes solo el storefront lo configuraba, así que una sesión
// vencida en /cuenta terminaba en logout en vez de refrescarse.
if (typeof window !== 'undefined') {
  setDefaultRefreshConfig({
    storageKey,
    refreshToken: () => readStoredSession(storageKey).refreshToken,
    isCurrent: (token, refreshToken) => {
      const current = readStoredSession(storageKey);
      return current.token === token && current.refreshToken === refreshToken;
    },
    onRefreshed: (token, refreshToken) => {
      // coordinatedRefresh ya publicó el par bajo el bloqueo. Volver a
      // escribir aquí podría restaurar una sesión sustituida en otra pestaña.
      const current = readStoredSession(storageKey);
      if (current.token !== token || current.refreshToken !== refreshToken) return;
      // Las vistas montadas guardan el token en estado React, no solo en
      // localStorage; sin este evento seguirían usando el token viejo.
      window.dispatchEvent(new CustomEvent<string>('sadel:token-refreshed', { detail: token }));
    },
    onRefreshFailed: () => forceSessionExpired(),
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== `${storageKey}.token`) return;
    const current = readStoredSession(storageKey);
    if (!current.token) forceSessionExpired();
    else window.dispatchEvent(new CustomEvent<string>('sadel:token-refreshed', { detail: current.token }));
  });
}

export default function SessionRefreshBootstrap() {
  useEffect(() => {
    if (isNativePlatform() || !('serviceWorker' in navigator)) return;
    const flush = () => {
      void navigator.serviceWorker.ready.then(registration => {
        registration.active?.postMessage({ type: 'FLUSH_PUSH_UNPAIRS' });
        registration.active?.postMessage({ type: 'FLUSH_PUSH_QUEUE' });
      }).catch(() => {});
    };
    flush();
    window.addEventListener('online', flush);
    const onVisible = () => { if (document.visibilityState === 'visible') flush(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', flush);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return null;
}
