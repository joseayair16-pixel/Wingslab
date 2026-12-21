'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { unsubscribeBrowserPush } from '@sadel/shared';
import { clearDriverSession, driverSessionReplaced, DriverAuthError, ensureDriverSession, getDriverProfile, loginDriver, logoutDriver, migrateLegacyDriverSession, readDriverSession, sameDriverSession, type DriverProfile, type DriverSession } from '../../../lib/driver-session';
import redWordmark from '../../../assets/wingslab-wordmark-red.png';
import whiteWordmark from '../../../assets/wingslab-wordmark.png';
import styles from './login.module.css';

export default function DriverAccountPage() {
  const router = useRouter();
  const [session, setSession] = useState<DriverSession | null>(null);
  const [profile, setProfile] = useState<DriverProfile | null>(null);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const verify = useCallback(async (current: DriverSession) => {
    let verified = current;
    try {
      const active = await ensureDriverSession(localStorage, current);
      verified = active;
      const user = await getDriverProfile(active);
      if (driverSessionReplaced(localStorage, active)) {
        const replacement = readDriverSession(localStorage);
        if (replacement) { setSession(replacement); void verify(replacement); }
        return;
      }
      if (!readDriverSession(localStorage)) return;
      setProfile(user);
      router.replace('/reparto');
    } catch (e) {
      const latest = readDriverSession(localStorage);
      if (latest && sameDriverSession(latest, verified) && latest.token !== verified.token) {
        setSession(latest); void verify(latest);
        return;
      }
      if (driverSessionReplaced(localStorage, current)) {
        const replacement = readDriverSession(localStorage);
        if (replacement) { setSession(replacement); void verify(replacement); }
        return;
      }
      setProfile(null);
      if (e instanceof DriverAuthError && e.status === 401) {
        clearDriverSession(localStorage);
        setSession(null);
        setError('La sesión expiró o la cuenta ya no está disponible. Inicia sesión de nuevo.');
      } else {
        setError('No se pudo verificar la cuenta. Comprueba tu conexión e intenta de nuevo.');
      }
    } finally {
      if (!driverSessionReplaced(localStorage, current)) setBusy(false);
    }
  }, [router]);

  useEffect(() => {
    migrateLegacyDriverSession(localStorage, sessionStorage);
    const stored = readDriverSession(localStorage);
    if (stored) { setSession(stored); void verify(stored); }
    else setBusy(false);
  }, [verify]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const current = await loginDriver(phone, password, localStorage);
      setPassword('');
      setSession(current);
      await verify(current);
    } catch (e) {
      setPassword('');
      setError(e instanceof DriverAuthError ? e.message : 'No se pudo iniciar sesión. Comprueba tu conexión y el almacenamiento del navegador.');
      setBusy(false);
    }
  }

  async function logout() {
    if (!session) return;
    setBusy(true);
    try {
      await logoutDriver(localStorage, session);
      await unsubscribeBrowserPush();
      setSession(null); setProfile(null); setError(''); setPassword('');
    } catch {
      setError('No se pudo confirmar el cierre de sesión. Comprueba tu conexión e intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.brand}>
          <img className={styles.logoLight} src={redWordmark.src} alt="WingsLab" />
          <img className={styles.logoDark} src={whiteWordmark.src} alt="" aria-hidden="true" />
          <p><span aria-hidden="true" />Panel de reparto<span aria-hidden="true" /></p>
        </header>
      <section className={styles.card} aria-labelledby="driver-login-title">
        <div className={styles.heading}>
          <span className={styles.icon}><img src="/seguimiento-moto.webp" alt="" aria-hidden="true" /></span>
          <div><h1 id="driver-login-title">Acceso a reparto</h1><p>Ingresa con los datos que te proporcionó el restaurante.</p></div>
        </div>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {busy ? <p role="status" className={styles.status}>Verificando acceso…</p> : profile ? (
          <div>
            <p className={styles.status}>Sesión iniciada: {profile.user.name} {profile.user.lastName}</p>
            <p role="status" className={styles.notice}>Abriendo el panel de reparto…</p>
            <button type="button" onClick={logout} className={styles.secondary}>Cerrar sesión</button>
          </div>
        ) : session ? (
          <div className={styles.form}>
            <button type="button" className={styles.submit} onClick={() => { setBusy(true); setError(''); void verify(session); }}>Reintentar verificación</button>
            <button type="button" className={styles.secondary} onClick={logout}>Cerrar sesión</button>
          </div>
        ) : (
          <form onSubmit={submit} className={styles.form}>
            <label htmlFor="driver-phone" className={styles.field}><span>Teléfono</span>
              <input id="driver-phone" type="tel" inputMode="numeric" autoComplete="username" pattern="[0-9]{10}" title="Ingresa los 10 dígitos de tu teléfono" maxLength={10} placeholder="10 dígitos" required value={phone} onChange={e => setPhone(e.target.value)} />
            </label>
            <label htmlFor="driver-password" className={styles.field}><span>Contraseña</span>
              <input id="driver-password" type="password" autoComplete="current-password" placeholder="Tu contraseña" required value={password} onChange={e => setPassword(e.target.value)} />
            </label>
            <button type="submit" className={styles.submit}>Iniciar sesión <ArrowRight size={18} aria-hidden="true" /></button>
          </form>
        )}
        <p className={styles.footer}><LockKeyhole size={14} aria-hidden="true" /> <span>¿Necesitas ayuda con tu cuenta? Contacta a tu restaurante.</span></p>
      </section>
      </div>
    </main>
  );
}
