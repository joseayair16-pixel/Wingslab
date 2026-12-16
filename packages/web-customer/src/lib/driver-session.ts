import { getWingslabApiUrl, hasRecentUserActivity } from '@sadel/shared';

const KEY = 'wingslab_driver_account_session';
const ACTIVITY_REFRESH_KEY = `${KEY}.activityRefreshAt`;
const LOCK = 'wingslab-driver-session-v1';
const ACTIVITY_REFRESH_INTERVAL_MS = 15 * 60_000;
const ACTIVITY_REFRESH_RETRY_MS = 60_000;
export type DriverSession = { token: string; expiresAt: number; refreshToken?: string; refreshExpiresAt?: number; sessionKey?: string };
export type DriverProfile = { user: { name: string; lastName: string | null; phone: string } };

export function readDriverSession(storage: Storage, now = Date.now()): DriverSession | null {
  try {
    const value = JSON.parse(storage.getItem(KEY) || 'null');
    if (typeof value?.token === 'string' && value.token && Number.isFinite(value.expiresAt)) {
      if (typeof value.refreshToken === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value.refreshToken) &&
          Number.isFinite(value.refreshExpiresAt) && value.refreshExpiresAt > now &&
          typeof value.sessionKey === 'string' && value.sessionKey) {
        return { token: value.token, expiresAt: value.expiresAt, refreshToken: value.refreshToken,
          refreshExpiresAt: value.refreshExpiresAt, sessionKey: value.sessionKey };
      }
      if (!value.refreshToken && value.expiresAt > now) return { token: value.token, expiresAt: value.expiresAt };
    }
    storage.removeItem(KEY);
  } catch {
    try { storage.removeItem(KEY); } catch { /* Storage may be disabled. */ }
  }
  return null;
}

export function clearDriverSession(storage: Storage) {
  try { storage.removeItem(KEY); } catch { /* Storage may be disabled. */ }
}

/** Una operación antigua nunca debe invalidar una sesión vigente diferente. */
export function driverSessionReplaced(storage: Storage, expected: DriverSession | null): boolean {
  const current = readDriverSession(storage);
  return !!current && (!expected || !sameDriverSession(current, expected));
}

export function sameDriverSession(a: DriverSession, b: DriverSession): boolean {
  return a.sessionKey && b.sessionKey ? a.sessionKey === b.sessionKey :
    a.token === b.token && a.expiresAt === b.expiresAt;
}

/** Move an existing tab-only session once; never overwrite a persistent account. */
export function migrateLegacyDriverSession(persistent: Storage, tab: Storage): void {
  if (readDriverSession(persistent)) {
    tab.removeItem(KEY);
    return;
  }
  const legacy = readDriverSession(tab);
  if (legacy) {
    persistent.setItem(KEY, JSON.stringify(legacy));
    tab.removeItem(KEY);
  }
}

export class DriverAuthError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request(path: string, options: RequestInit) {
  const response = await fetch(`${getWingslabApiUrl().replace(/\/$/, '')}${path}`, {
    ...options, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) {
    const message = response.status === 401 ? 'Credenciales inválidas o sesión expirada.'
      : response.status === 429 ? 'Demasiados intentos. Intenta más tarde.'
      : 'No se pudo conectar con el servicio de acceso. Intenta de nuevo.';
    throw new DriverAuthError(response.status, message);
  }
  return response.json();
}

async function locked<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    throw new DriverAuthError(0, 'Este navegador no permite renovar la sesión de forma segura.');
  }
  return navigator.locks.request(LOCK, { mode: 'exclusive' }, operation);
}

/** Single-use rotation must be serialized across tabs, including logout. */
export async function ensureDriverSession(storage: Storage, expected: DriverSession, force = false): Promise<DriverSession> {
  const current = readDriverSession(storage);
  if (!current || !sameDriverSession(current, expected)) throw new DriverAuthError(401, 'La sesión cambió.');
  if (!current.refreshToken) {
    if (current.expiresAt <= Date.now()) throw new DriverAuthError(401, 'La sesión expiró.');
    return current;
  }
  const activityRefreshDue = () => {
    if (!hasRecentUserActivity()) return false;
    try {
      const last = Number(storage.getItem(ACTIVITY_REFRESH_KEY));
      if (Number.isFinite(last) && last > 0 && Date.now() - last < ACTIVITY_REFRESH_INTERVAL_MS) return false;
      const attempted = Number(storage.getItem(`${ACTIVITY_REFRESH_KEY}.attempt`));
      return !Number.isFinite(attempted) || attempted <= 0 || Date.now() - attempted >= ACTIVITY_REFRESH_RETRY_MS;
    } catch { return false; }
  };
  if (!force && current.expiresAt > Date.now() + 120_000 && !activityRefreshDue()) return current;
  return locked(async () => {
    const latest = readDriverSession(storage);
    if (!latest || !sameDriverSession(latest, expected)) throw new DriverAuthError(401, 'La sesión cambió.');
    if (!latest.refreshToken || (!force && latest.expiresAt > Date.now() + 120_000 && !activityRefreshDue()) ||
        (force && latest.token !== expected.token)) return latest;
    const activityExtension = activityRefreshDue();
    if (activityExtension) {
      try { storage.setItem(`${ACTIVITY_REFRESH_KEY}.attempt`, String(Date.now())); } catch { /* Best-effort retry throttle. */ }
    }
    const startedAt = Date.now();
    let result;
    try {
      result = await request('/auth/wingslab-driver/refresh', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: latest.refreshToken, activity: hasRecentUserActivity() }),
      });
    } catch (error) {
      if (error instanceof DriverAuthError && error.status === 401 &&
          !driverSessionReplaced(storage, latest)) clearDriverSession(storage);
      throw error;
    }
    const { token, expiresIn, refreshToken, refreshExpiresAt } = result?.data || {};
    if (result?.success !== true || typeof token !== 'string' || !token ||
        typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0 ||
        typeof refreshToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(refreshToken)) {
      throw new DriverAuthError(0, 'Respuesta de renovación inválida.');
    }
    const parsedRefreshExpiry = typeof refreshExpiresAt === 'string' ? Date.parse(refreshExpiresAt) : NaN;
    // Si la fecha falta o es inválida, conservar el límite anterior; descartar
    // el sucesor consumiría la única credencial aún utilizable del repartidor.
    const nextRefreshExpiry = Number.isFinite(parsedRefreshExpiry) && parsedRefreshExpiry > Date.now()
      ? parsedRefreshExpiry : latest.refreshExpiresAt;
    const updated = { ...latest, token, expiresAt: startedAt + expiresIn * 1000, refreshToken,
      refreshExpiresAt: nextRefreshExpiry };
    const check = readDriverSession(storage);
    if (!check || !sameDriverSession(check, latest) || check.refreshToken !== latest.refreshToken) {
      throw new DriverAuthError(401, 'La sesión cambió.');
    }
    storage.setItem(KEY, JSON.stringify(updated));
    if (activityExtension) {
      try {
        storage.setItem(ACTIVITY_REFRESH_KEY, String(Date.now()));
        storage.removeItem(`${ACTIVITY_REFRESH_KEY}.attempt`);
      } catch { /* Session rotation already committed locally. */ }
    }
    return updated;
  });
}

/** Keep the credential on network failure: remote logout was not confirmed. */
export async function logoutDriver(storage: Storage, expected: DriverSession): Promise<void> {
  const perform = async () => {
    const current = readDriverSession(storage);
    if (!current || !sameDriverSession(current, expected)) return;
    if (current.refreshToken) {
      await request('/auth/wingslab-driver/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(current.expiresAt > Date.now() ? { Authorization: `Bearer ${current.token}` } : {}) },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
    }
    const latest = readDriverSession(storage);
    if (latest && sameDriverSession(latest, current)) {
      clearDriverSession(storage);
      try {
        storage.removeItem(ACTIVITY_REFRESH_KEY);
        storage.removeItem(`${ACTIVITY_REFRESH_KEY}.attempt`);
      } catch { /* Storage may be disabled. */ }
    }
  };
  return expected.refreshToken ? locked(perform) : perform();
}

export async function loginDriver(phone: string, password: string, storage: Storage): Promise<DriverSession> {
  const normalizedPhone = phone.trim();
  if (!/^\d{10}$/.test(normalizedPhone)) {
    throw new DriverAuthError(0, 'Ingresa un teléfono de 10 dígitos.');
  }
  if (!password) {
    throw new DriverAuthError(0, 'Ingresa tu contraseña.');
  }
  const startedAt = Date.now();
  const result = await request('/auth/wingslab-driver/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: normalizedPhone, password }),
  });
  const { token, expiresIn, refreshToken, refreshExpiresAt } = result?.data || {};
  if (result?.success !== true || typeof token !== 'string' || !token ||
      typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new DriverAuthError(0, 'Respuesta de acceso inválida.');
  }
  const renewable = typeof refreshToken === 'string' && /^[A-Za-z0-9_-]{43}$/.test(refreshToken) &&
    typeof refreshExpiresAt === 'string' && Number.isFinite(Date.parse(refreshExpiresAt)) && Date.parse(refreshExpiresAt) > Date.now();
  if ((refreshToken !== undefined || refreshExpiresAt !== undefined) && !renewable) throw new DriverAuthError(0, 'Respuesta de acceso inválida.');
  const session: DriverSession = { token, expiresAt: startedAt + expiresIn * 1000,
    ...(renewable ? { refreshToken, refreshExpiresAt: Date.parse(refreshExpiresAt), sessionKey: crypto.randomUUID() } : {}) };
  if (session.expiresAt <= Date.now()) throw new DriverAuthError(401, 'La sesión expiró. Inicia sesión de nuevo.');
  if (renewable) await locked(async () => {
    try {
      storage.removeItem(ACTIVITY_REFRESH_KEY);
      storage.removeItem(`${ACTIVITY_REFRESH_KEY}.attempt`);
    } catch { /* Storage may be disabled. */ }
    storage.setItem(KEY, JSON.stringify(session));
  });
  else storage.setItem(KEY, JSON.stringify(session));
  return session;
}

export async function getDriverProfile(session: DriverSession): Promise<DriverProfile> {
  if (session.expiresAt <= Date.now()) throw new DriverAuthError(401, 'La sesión expiró. Inicia sesión de nuevo.');
  const result = await request('/auth/wingslab-driver/me', {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (result?.success !== true || typeof result?.data?.user?.name !== 'string') {
    throw new DriverAuthError(0, 'Respuesta de cuenta inválida.');
  }
  return result.data;
}
