'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import DeliveryTicket from './ver/[token]/DeliveryTicket';
import { clearDriverSession, driverSessionReplaced, DriverAuthError, ensureDriverSession, getDriverProfile, migrateLegacyDriverSession, readDriverSession, sameDriverSession, type DriverSession } from '../../lib/driver-session';

export default function DriverPage() {
  const router = useRouter();
  const [state, setState] = useState<'checking' | 'ready' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);

  const goToLogin = useCallback((expected?: DriverSession) => {
    if (expected && driverSessionReplaced(localStorage, expected)) {
      setAttempt(value => value + 1);
      return;
    }
    setState('checking');
    if (expected) clearDriverSession(localStorage);
    router.replace('/reparto/acceso');
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    migrateLegacyDriverSession(localStorage, sessionStorage);
    const session = readDriverSession(localStorage);
    if (!session) {
      router.replace('/reparto/acceso');
      return;
    }
    let timer: number | undefined;
    let verified = session;
    void ensureDriverSession(localStorage, session).then(async current => {
      verified = current;
      await getDriverProfile(current);
      return current;
    }).then(current => {
      if (cancelled) return;
      if (driverSessionReplaced(localStorage, current) || !readDriverSession(localStorage)) {
        goToLogin(current);
        return;
      }
      setState('ready');
      timer = window.setTimeout(() => setAttempt(value => value + 1), Math.max(1000, current.expiresAt - Date.now() - 60_000));
    }).catch((error: unknown) => {
      if (cancelled) return;
      const latest = readDriverSession(localStorage);
      if (driverSessionReplaced(localStorage, session) ||
          (latest && sameDriverSession(latest, verified) && latest.token !== verified.token)) setAttempt(value => value + 1);
      else if (error instanceof DriverAuthError && error.status === 401) goToLogin(session);
      else setState('error');
    });
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [attempt, goToLogin, router]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key && event.key !== 'wingslab_driver_account_session')) return;
      if (!readDriverSession(localStorage)) router.replace('/reparto/acceso');
      else setAttempt(value => value + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [router]);

  if (state === 'ready') return <DeliveryTicket accountMode />;
  if (state === 'error') return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 px-6 text-center">
      <p role="alert">No se pudo verificar la cuenta. Comprueba tu conexión e intenta de nuevo.</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>Reintentar</button>
      <button type="button" onClick={() => goToLogin()}>Volver al acceso</button>
    </main>
  );
  return <p role="status" className="flex min-h-[100dvh] items-center justify-center">Verificando acceso…</p>;
}
