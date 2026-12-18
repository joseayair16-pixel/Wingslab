import { hasRecentUserActivity } from './user-activity';

export type ApiErrorResponse = {
  success: false;
  error: {
    code: string;
    message: string;
  };
};

export type ApiRequestErrorKind =
  | 'network'
  | 'timeout'
  | 'auth'
  | 'forbidden'
  | 'validation'
  | 'business'
  | 'server'
  | 'unknown';

export class ApiRequestError extends Error {
  code?: string;
  status?: number;
  kind: ApiRequestErrorKind;
  isTransient: boolean;

  constructor(params: {
    message: string;
    kind: ApiRequestErrorKind;
    code?: string;
    status?: number;
    isTransient?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.code = params.code;
    this.status = params.status;
    this.kind = params.kind;
    this.isTransient = params.isTransient ?? false;
  }
}

export type AuthUser = {
  id: string;
  name: string;
  lastName?: string | null;
  phone: string;
  role: 'ADMIN' | 'RESTAURANT' | 'CUSTOMER' | 'DRIVER';
  region: string;
  status: string;
  profilePhoto?: string | null;
  dateOfBirth?: string;
  createdAt?: string;
  mustChangePassword?: boolean;
};

export type SendCodeResponse = {
  success: true;
  data: {
    phone: string;
    expiresInSeconds: number;
    mockCode?: string;
  };
};

export type AuthResponse = {
  success: true;
  data: {
    token: string;
    refreshToken?: string;
    user: AuthUser;
  };
};

export type UploadAssetKind =
  | 'restaurant-logo'
  | 'restaurant-cover'
  | 'product-image';

export type UploadAssetResponse = {
  success: true;
  data: {
    url: string;
    publicId: string;
    format?: string;
    width?: number;
    height?: number;
    bytes?: number;
    provider: 'cloudinary' | 'memory';
    deliveryType: 'upload';
  };
};

export function getApiErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null) {
    // Handle standard API errors
    if ('error' in payload && typeof (payload as any).error?.message === 'string') {
      return (payload as any).error.message;
    }
    // Handle direct ZodError
    if ('issues' in payload && Array.isArray((payload as any).issues) && (payload as any).issues.length > 0) {
      return (payload as any).issues[0].message;
    }
    // Handle wrapped ZodError
    if ('error' in payload && typeof (payload as any).error === 'object' && 'issues' in (payload as any).error && Array.isArray((payload as any).error.issues) && (payload as any).error.issues.length > 0) {
      return (payload as any).error.issues[0].message;
    }
  }

  return fallback;
}

function getApiErrorCode(payload: unknown): string | undefined {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof (payload as { error?: { code?: unknown } }).error?.code === 'string'
  ) {
    return (payload as { error: { code: string } }).error.code;
  }

  return undefined;
}

function classifyResponseError(status: number): {
  kind: ApiRequestErrorKind;
  isTransient: boolean;
} {
  if (status === 401) {
    return { kind: 'auth', isTransient: false };
  }

  if (status === 403) {
    return { kind: 'forbidden', isTransient: false };
  }

  if (status === 400 || status === 404 || status === 422) {
    return { kind: 'validation', isTransient: false };
  }

  if (status >= 409 && status < 500) {
    return { kind: 'business', isTransient: false };
  }

  if (status >= 500) {
    return { kind: 'server', isTransient: true };
  }

  return { kind: 'unknown', isTransient: false };
}

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function isTransientRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError && error.isTransient;
}

export function isAuthRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError && (error.kind === 'auth' || error.kind === 'forbidden');
}

/**
 * ¿Este error justifica cerrar la sesión? Solo cuando es irrecuperable:
 * - 401: token inválido/expirado sin refresh posible, usuario eliminado.
 * - 404 + USER_NOT_FOUND: la cuenta ya no existe.
 * - 403 + ACCOUNT_DISABLED: baja lógica de la cuenta.
 *
 * Los demás 403 (permisos insuficientes, validaciones de negocio como el
 * código de cambio de teléfono) NO cierran sesión: la credencial sigue
 * siendo válida y el usuario debe ver el mensaje, no el login.
 */
export function isSessionInvalidError(error: unknown): error is ApiRequestError {
  if (!(error instanceof ApiRequestError)) return false;
  if (error.status === 401) return true;
  if (error.status === 404 && error.code === 'USER_NOT_FOUND') return true;
  if (error.status === 403 && error.code === 'ACCOUNT_DISABLED') return true;
  return false;
}

// Global hook so any authenticated request can force the app to log out when
// the server rejects the session (e.g. the user was deleted from the DB).
let sessionExpiredHandler: (() => void) | null = null;

export function setGlobalSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

// Disparador público para casos fuera del pipeline de requestJson
// (ej. socket.io rechazado por token expirado/inválido).
export function forceSessionExpired(): void {
  notifySessionExpired();
}

function notifySessionExpired(): void {
  try {
    sessionExpiredHandler?.();
  } catch (error) {
    console.error('Error en manejador global de sesión expirada:', error);
  }
}

export type PublishedAppVersion = {
  versionName: string;
  versionCode: number;
  url: string;
  changelog?: string;
  required?: boolean;
};

/**
 * Consulta la versión publicada del APK de una app (comensal, restaurante…).
 * `path` es la ruta del endpoint que la sirve (`/app/version` por defecto).
 * Devuelve `null` si no hay release publicado o falla la petición.
 */
export async function fetchPublishedAppVersion(
  apiBase: string,
  path = '/app/version',
): Promise<PublishedAppVersion | null> {
  try {
    const res = await fetch(`${apiBase}${path}`);
    if (!res.ok) return null;
    const json = (await res.json()) as { success: boolean; data: any };
    const d = json?.data;
    if (!d || !d.url || !Number.isFinite(d.versionCode)) return null;
    return {
      versionName: String(d.versionName ?? ''),
      versionCode: d.versionCode,
      url: String(d.url),
      changelog: d.changelog ? String(d.changelog) : undefined,
      required: typeof d.required === 'boolean' ? d.required : undefined,
    };
  } catch {
    return null;
  }
}

export function getRequestErrorMessage(
  error: unknown,
  fallback = 'No se pudo completar la solicitud.'
): string {
  if (error instanceof ApiRequestError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return fallback;
}

/**
 * Only accept a same-origin absolute path as a stored API base. A value like
 * `//evil.com` would make `fetch` send the Bearer token to another origin.
 */
function safeStoredApiBase(value: string | null): string | null {
  if (!value) return null;
  if (!/^\/(?!\/)/.test(value) || value.includes('\\') || value.includes('..')) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

function readLocalStorageValue(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/**
 * El `exp` del JWT es una fuente NO autoritativa: solo permite PROGRAMAR la
 * renovación cuando el refresh no devolvió `expiresIn`. Nunca se usa para
 * decidir si una sesión es válida (eso lo hace el servidor).
 */
function decodeJwtExpirationMs(token: string | null): number | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    let encoded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (encoded.length % 4) encoded += '=';
    const payload = JSON.parse(atob(encoded)) as { exp?: unknown };
    if (typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp * 1000;
    }
  } catch {
    /* token opaco o payload no decodificable: sin vencimiento programable */
  }
  return null;
}

/** `expiresIn` (segundos) del refresh manda; el JWT exp solo programa. */
function computeTokenExpiresAt(token: string, expiresIn?: number, now = Date.now()): number | null {
  if (typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0) {
    return now + expiresIn * 1000;
  }
  return decodeJwtExpirationMs(token);
}

function readTokenExpiresAt(storageKey: string, token: string | null): number | null {
  try {
    const raw = window.localStorage.getItem(`${storageKey}.tokenExpiresAt`);
    if (raw !== null) {
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0) return value;
    }
  } catch {
    /* localStorage puede estar deshabilitado */
  }
  return decodeJwtExpirationMs(token);
}

function publishTokenExpiresAt(storageKey: string, expiresAt: number | null): void {
  const key = `${storageKey}.tokenExpiresAt`;
  if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > 0) {
    window.localStorage.setItem(key, String(expiresAt));
  } else {
    window.localStorage.removeItem(key);
  }
}

export function readStoredSession(storageKey: string): {
  apiBase: string | null;
  token: string | null;
  refreshToken: string | null;
  tokenExpiresAt: number | null;
  user: AuthUser | null;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { apiBase: null, token: null, refreshToken: null, tokenExpiresAt: null, user: null };
    }
    const apiBase = safeStoredApiBase(window.localStorage.getItem(`${storageKey}.apiBase`));
    const token = window.localStorage.getItem(`${storageKey}.token`);
    const refreshToken = window.localStorage.getItem(`${storageKey}.refreshToken`);
    const serializedUser = window.localStorage.getItem(`${storageKey}.user`);

    return {
      apiBase,
      token,
      refreshToken,
      tokenExpiresAt: readTokenExpiresAt(storageKey, token),
      user: serializedUser ? (JSON.parse(serializedUser) as AuthUser) : null,
    };
  } catch (error) {
    console.error('Error reading stored session from localStorage:', error);
    return { apiBase: null, token: null, refreshToken: null, tokenExpiresAt: null, user: null };
  }
}

export function persistStoredSession(params: {
  storageKey: string;
  apiBase: string;
  token: string;
  refreshToken?: string;
  user: AuthUser;
  replaceRefreshToken?: boolean;
  /** Segundos devueltos por `/auth/refresh`; fuente de verdad del vencimiento. */
  expiresIn?: number;
  /** Fecha absoluta ya calculada (p. ej. por la rotación bajo lock). */
  tokenExpiresAt?: number;
}): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(`${params.storageKey}.apiBase`, params.apiBase);
      if (params.replaceRefreshToken) {
        window.localStorage.setItem(`${params.storageKey}.sessionId`, `${Date.now()}-${Math.random()}-${Math.random()}`);
        window.localStorage.removeItem(`${params.storageKey}.refreshOperation`);
        window.localStorage.removeItem(`${params.storageKey}.activityRefreshAt`);
        window.localStorage.removeItem(`${params.storageKey}.activityRefreshAttemptAt`);
      }
      if (params.refreshToken) {
        window.localStorage.setItem(`${params.storageKey}.refreshToken`, params.refreshToken);
      } else if (params.replaceRefreshToken) {
        window.localStorage.removeItem(`${params.storageKey}.refreshToken`);
      }
      window.localStorage.setItem(`${params.storageKey}.user`, JSON.stringify(params.user));
      const expiresAt = typeof params.tokenExpiresAt === 'number'
        ? params.tokenExpiresAt
        : computeTokenExpiresAt(params.token, params.expiresIn);
      publishTokenExpiresAt(params.storageKey, expiresAt);
      // Token is the cross-tab commit notification: publish it only after the
      // matching identity, refresh credential and expiry have been stored.
      window.localStorage.setItem(`${params.storageKey}.token`, params.token);
    }
  } catch (error) {
    console.error('Error writing session to localStorage:', error);
  }
}

export function persistApiBase(storageKey: string, apiBase: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(`${storageKey}.apiBase`, apiBase);
    }
  } catch (error) {
    console.error('Error writing apiBase to localStorage:', error);
  }
}

export function clearStoredSession(storageKey: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`${storageKey}.token`);
      window.localStorage.removeItem(`${storageKey}.tokenExpiresAt`);
      window.localStorage.removeItem(`${storageKey}.refreshToken`);
      window.localStorage.removeItem(`${storageKey}.user`);
      window.localStorage.removeItem(`${storageKey}.sessionId`);
      window.localStorage.removeItem(`${storageKey}.refreshOperation`);
      window.localStorage.removeItem(`${storageKey}.activityRefreshAt`);
      window.localStorage.removeItem(`${storageKey}.activityRefreshAttemptAt`);
    }
  } catch (error) {
    console.error('Error clearing session from localStorage:', error);
  }
}

const requestCache = new Map<string, { data: unknown; ts: number }>();
const CACHE_TTL = 30_000;

function getCacheKey(apiBase: string, path: string): string {
  return `${apiBase}${path}`;
}

export type RefreshConfig = {
  storageKey?: string;
  refreshToken: string | (() => string | null | undefined);
  onRefreshed: (accessToken: string, newRefreshToken: string) => void;
  onRefreshFailed: () => void;
  isCurrent?: (accessToken: string, refreshToken: string | null | undefined) => boolean;
};

// Optional app-wide default used when an individual call doesn't supply its own
// refreshConfig (e.g. the customer app wires this once at startup so every
// requestJson call can transparently recover from an expired access token).
let defaultRefreshConfig: RefreshConfig | null = null;

export function setDefaultRefreshConfig(config: RefreshConfig | null): void {
  defaultRefreshConfig = config;
}

function resolveRefreshToken(config: RefreshConfig): string | null | undefined {
  return typeof config.refreshToken === 'function' ? config.refreshToken() : config.refreshToken;
}

type RefreshOutcome =
  | { ok: true; token: string; refreshToken: string; expiresIn?: number }
  | { ok: false; definitive: boolean };

// Vuelos de refresh en curso, claveados por destino + token. Todas las
// peticiones que reciben 401 al mismo tiempo comparten UNA sola rotación en
// el backend: sin esto, cada una rota por su cuenta, la primera revoca el
// token de las demás y esas terminan deslogueando al usuario aunque todo
// fuera válido (carrera clásica de refresh).
const inflightRefreshes = new Map<string, Promise<RefreshOutcome>>();

/**
 * Renueva el access token con reintento ante fallos transitorios (red,
 * timeout, 5xx, 429 o respuesta incompleta). Solo un rechazo definitivo del
 * servidor marca `definitive: true`, que es el ÚNICO caso
 * en que la app debe cerrar la sesión. Un fallo transitorio persistente se
 * reporta como no-definitivo para que la sesión se conserve y la UI reintente.
 */
export async function refreshAccessToken(
  apiBase: string,
  refreshToken: string,
  timeoutMs: number,
  operation?: string,
): Promise<RefreshOutcome> {
  const key = `${apiBase}::${refreshToken}`;
  const existing = inflightRefreshes.get(key);
  if (existing) return existing;

  const task = (async (): Promise<RefreshOutcome> => {
    const maxAttempts = 3;
    // A failed transport or server response does not prove that the server
    // rolled back. If a later retry rejects the old credential, the first
    // attempt may have committed and lost its response.
    let ambiguousAttempt = false;
    for (let i = 0; i < maxAttempts; i += 1) {
      let res: Response;
      let payload: { success?: boolean; data?: { token?: string; refreshToken?: string; expiresIn?: number } } | null = null;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
        try {
          res = await fetch(`${apiBase}/auth/refresh`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ refreshToken, ...(operation ? { operation } : {}), activity: hasRecentUserActivity() }),
            signal: controller.signal,
          });
          if (res.status !== 429 && res.status < 500) {
            try {
              payload = (await res.json()) as { success?: boolean; data?: { token?: string; refreshToken?: string; expiresIn?: number } };
            } catch (error) {
              if (controller.signal.aborted) throw error;
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        ambiguousAttempt = true;
        // Red caída o timeout: reintentar con backoff, nunca desloguear por esto.
        if (i < maxAttempts - 1) {
          await wait(400 * (i + 1));
          continue;
        }
        return { ok: false, definitive: false };
      }

      if (res.status === 429 || res.status >= 500) {
        ambiguousAttempt = true;
        if (i < maxAttempts - 1) {
          await wait(500 * (i + 1));
          continue;
        }
        return { ok: false, definitive: false };
      }

      if (res.ok && payload?.success && payload.data?.token && (!operation || payload.data.refreshToken)) {
        const expiresIn = payload.data.expiresIn;
        return {
          ok: true,
          token: payload.data.token,
          refreshToken: payload.data.refreshToken || refreshToken,
          ...(typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0 ? { expiresIn } : {}),
        };
      }
      if (res.ok) {
        // The server may have consumed the credential even if its response
        // was truncated. Keep the operation so it can be recovered later.
        ambiguousAttempt = true;
        if (i < maxAttempts - 1) {
          await wait(400 * (i + 1));
          continue;
        }
        return { ok: false, definitive: false };
      }
      // A 4xx definitively rejects an idempotent operation.
      return { ok: false, definitive: operation ? true : !ambiguousAttempt };
    }
    return { ok: false, definitive: false };
  })();

  inflightRefreshes.set(key, task);
  try {
    return await task;
  } finally {
    inflightRefreshes.delete(key);
  }
}

/** Serialize refresh and logout across tabs. Never rotate without cross-tab locking. */
async function coordinatedRefresh(apiBase: string, storageKey: string, token: string, refreshToken: string, timeoutMs: number): Promise<RefreshOutcome> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) return { ok: false, definitive: false };
  const sessionId = window.localStorage.getItem(`${storageKey}.sessionId`);
  return navigator.locks.request(`wingslab:session:${storageKey}`, async () => {
    const current = readStoredSession(storageKey);
    if (window.localStorage.getItem(`${storageKey}.sessionId`) !== sessionId || !current.token || !current.refreshToken) {
      return { ok: false, definitive: false };
    }
    if (current.token !== token || current.refreshToken !== refreshToken) {
      // Legacy sessions without an identity marker cannot safely adopt another tab's session.
      return sessionId ? { ok: true, token: current.token, refreshToken: current.refreshToken } : { ok: false, definitive: false };
    }
    const operationKey = `${storageKey}.refreshOperation`;
    let operation = window.localStorage.getItem(operationKey);
    if (!operation || !/^[A-Za-z0-9_-]{43}$/.test(operation)) {
      const bytes = new Uint8Array(32);
      globalThis.crypto.getRandomValues(bytes);
      operation = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      window.localStorage.setItem(operationKey, operation);
    }
    const startedAt = Date.now();
    const outcome = await refreshAccessToken(apiBase, refreshToken, timeoutMs, operation);
    const latest = readStoredSession(storageKey);
    if (window.localStorage.getItem(`${storageKey}.sessionId`) !== sessionId || latest.token !== token || latest.refreshToken !== refreshToken) {
      return { ok: false, definitive: false };
    }
    if (outcome.ok) {
      window.localStorage.setItem(`${storageKey}.refreshToken`, outcome.refreshToken);
      publishTokenExpiresAt(storageKey, computeTokenExpiresAt(outcome.token, outcome.expiresIn, startedAt));
      // Publish the access token last as the cross-tab commit notification.
      window.localStorage.setItem(`${storageKey}.token`, outcome.token);
      window.localStorage.removeItem(operationKey);
    } else if (outcome.definitive) {
      window.localStorage.removeItem(operationKey);
    }
    return outcome;
  });
}

const DEFAULT_FRESH_SKEW_MS = 60_000;
const ACTIVITY_REFRESH_INTERVAL_MS = 15 * 60_000;
const ACTIVITY_REFRESH_RETRY_MS = 60_000;

function needsActivityRefresh(storageKey: string): boolean {
  try {
    const value = Number(window.localStorage.getItem(`${storageKey}.activityRefreshAt`));
    if (Number.isFinite(value) && value > 0 && Date.now() - value < ACTIVITY_REFRESH_INTERVAL_MS) return false;
    const attempted = Number(window.localStorage.getItem(`${storageKey}.activityRefreshAttemptAt`));
    return !Number.isFinite(attempted) || attempted <= 0 || Date.now() - attempted >= ACTIVITY_REFRESH_RETRY_MS;
  } catch {
    return false;
  }
}

export type EnsureFreshAccessTokenResult =
  | { ok: true; token: string; refreshToken: string; refreshed: boolean }
  | { ok: false; definitive: boolean; sessionChanged: boolean };

/**
 * Renueva el access token ANTES del vencimiento, sin esperar a un 401.
 *
 * - Nunca llama a `refreshAccessToken` directamente: toda rotación pasa por
 *   `coordinatedRefresh` (single-flight + lock entre pestañas + idempotencia).
 * - `isActive() === false` NO rota nada (pestaña en segundo plano, sesión
 *   sustituida, usuario inactivo…).
 * - Sin Web Locks falla cerrado: no hay rotación insegura ni publicación de
 *   `tokenExpiresAt`; el pipeline reactivo del 401 tampoco podrá rotar.
 * - El vencimiento publicado se deriva del `expiresIn` del refresh; si no viene,
 *   del `exp` del JWT solo para programar la siguiente renovación.
 */
export async function ensureFreshAccessToken(params: {
  apiBase: string;
  storageKey: string;
  skewMs?: number;
  timeoutMs?: number;
  force?: boolean;
  isActive?: () => boolean;
}): Promise<EnsureFreshAccessTokenResult> {
  const failClosed = (): EnsureFreshAccessTokenResult => ({ ok: false, definitive: false, sessionChanged: false });
  try {
    if (typeof window === 'undefined' || !window.localStorage ||
        typeof navigator === 'undefined' || !navigator.locks?.request) {
      return failClosed();
    }
    if (params.isActive && !params.isActive()) return failClosed();

    const stored = readStoredSession(params.storageKey);
    if (!stored.token || !stored.refreshToken) return failClosed();

    const skewMs = typeof params.skewMs === 'number' && Number.isFinite(params.skewMs)
      ? Math.max(0, params.skewMs)
      : DEFAULT_FRESH_SKEW_MS;
    // `tokenExpiresAt` ya trae como último recurso el `exp` del JWT, que solo
    // sirve para decidir cuándo renovar, nunca para confiar en la sesión.
    if (!params.force && (stored.tokenExpiresAt === null || Date.now() + skewMs < stored.tokenExpiresAt)) {
      return { ok: true, token: stored.token, refreshToken: stored.refreshToken, refreshed: false };
    }

    const sessionId = window.localStorage.getItem(`${params.storageKey}.sessionId`);
    const outcome = await coordinatedRefresh(
      params.apiBase,
      params.storageKey,
      stored.token,
      stored.refreshToken,
      Math.max(0, params.timeoutMs ?? 15_000),
    );

    const current = readStoredSession(params.storageKey);
    const sameSession = window.localStorage.getItem(`${params.storageKey}.sessionId`) === sessionId;
    const unchanged = current.token === stored.token && current.refreshToken === stored.refreshToken;
    const alreadyApplied = outcome.ok && current.token === outcome.token && current.refreshToken === outcome.refreshToken;
    // Una rotación de otra pestaña (o un logout) durante el await invalida
    // cualquier resultado: no publicamos fechas de una sesión que ya no es la nuestra.
    if (!sameSession || (!unchanged && !alreadyApplied)) {
      return { ok: false, definitive: false, sessionChanged: true };
    }
    if (!outcome.ok) return { ok: false, definitive: outcome.definitive, sessionChanged: false };
    return { ok: true, token: outcome.token, refreshToken: outcome.refreshToken, refreshed: !unchanged };
  } catch {
    return failClosed();
  }
}

/** Remote logout retains the local session if revocation cannot be confirmed. */
export async function logoutStoredSession(apiBase: string, storageKey: string, expectedToken: string): Promise<'closed' | 'changed'> {
  const initial = readStoredSession(storageKey);
  const sessionId = window.localStorage.getItem(`${storageKey}.sessionId`);
  if (!initial.token || initial.token !== expectedToken) return 'changed';
  if (typeof navigator === 'undefined' || !navigator.locks?.request) throw new Error('No se puede cerrar la sesión de forma segura en este navegador.');
  return navigator.locks.request(`wingslab:session:${storageKey}`, async () => {
    const current = readStoredSession(storageKey);
    if (!current.token || window.localStorage.getItem(`${storageKey}.sessionId`) !== sessionId ||
        (!sessionId && (current.token !== initial.token || current.refreshToken !== initial.refreshToken))) return 'changed';
    if (!current.refreshToken) throw new Error('La sesión no admite cierre remoto.');
    if (current.refreshToken) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(`${apiBase}/auth/logout`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken: current.refreshToken }), signal: controller.signal,
          cache: 'no-store', credentials: 'omit',
        });
        if (!response.ok) throw new Error('No se confirmó el cierre remoto.');
      } finally { clearTimeout(timer); }
    }
    const latest = readStoredSession(storageKey);
    if (latest.token !== current.token || latest.refreshToken !== current.refreshToken ||
        window.localStorage.getItem(`${storageKey}.sessionId`) !== sessionId) return 'changed';
    clearStoredSession(storageKey);
    return 'closed';
  });
}

/** Socket mínimo necesario para la recuperación de autenticación. */
export type ReconnectableSocket = {
  disconnect: () => void;
  connect: () => void;
  auth: unknown;
};

export type SocketSessionOutcome =
  | { ok: true; token: string }
  | { ok: false; definitive: boolean };

/** Bind control events to the session that created this socket, not a later login. */
export function createSocketSessionHandler(params: {
  apiBase: string;
  storageKey: string;
  socket: ReconnectableSocket;
  isActive?: () => boolean;
  onLoggedOut: () => void;
  onStatus?: (status: 'reconnecting' | 'idle') => void;
}): (event: { reason?: string }) => void {
  const initial = readStoredSession(params.storageKey);
  const sessionId = window.localStorage.getItem(`${params.storageKey}.sessionId`);
  let handling = false;
  const current = () => {
    const session = readStoredSession(params.storageKey);
    return !!session.token && (params.isActive?.() ?? true) &&
      window.localStorage.getItem(`${params.storageKey}.sessionId`) === sessionId &&
      (sessionId !== null || session.token === initial.token);
  };
  return (event) => {
    if (!current() || (event?.reason !== 'expired' && event?.reason !== 'revoked')) return;
    if (event.reason === 'revoked') {
      params.socket.disconnect();
      clearStoredSession(params.storageKey);
      params.onLoggedOut();
      return;
    }
    if (handling) return;
    handling = true;
    void handleSocketUnauthorized({ ...params, isActive: current, onLoggedOut: () => {
      if (current()) params.onLoggedOut();
    } }).finally(() => { handling = false; });
  };
}

/**
 * Renueva la sesión guardada para reautenticar un socket rechazado
 * (UNAUTHORIZED), reutilizando el pipeline HTTP existente
 * (`refreshAccessToken`: single-flight, reintentos transitorios, distinción
 * definitivo/transitorio). Persiste el par rotado y avisa con el evento
 * `sadel:token-refreshed` para que las vistas montadas sincronicen su estado.
 * Nunca lanza: el resultado indica si se puede reconectar, si la sesión murió
 * (definitivo) o si hay que esperar y reintentar de forma controlada.
 */
export async function refreshStoredSessionForSocket(params: {
  apiBase: string;
  storageKey: string;
  timeoutMs?: number;
}): Promise<SocketSessionOutcome> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ok: false, definitive: true };
    }
    const stored = readStoredSession(params.storageKey);
    const sessionId = window.localStorage.getItem(`${params.storageKey}.sessionId`);
    if (!stored.refreshToken) return { ok: false, definitive: true };
    const outcome = await coordinatedRefresh(
      params.apiBase,
      params.storageKey,
      stored.token || '',
      stored.refreshToken,
      Math.max(0, params.timeoutMs ?? 15_000),
    );
    const current = readStoredSession(params.storageKey);
    if (window.localStorage.getItem(`${params.storageKey}.sessionId`) !== sessionId) {
      return { ok: false, definitive: false };
    }
    const unchanged = current.token === stored.token && current.refreshToken === stored.refreshToken;
    const alreadyApplied = outcome.ok && current.token === outcome.token && current.refreshToken === outcome.refreshToken;
    if (!unchanged && !alreadyApplied) return { ok: false, definitive: false };
    if (!outcome.ok) return { ok: false, definitive: outcome.definitive };
    try {
      if (typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent<string>('sadel:token-refreshed', { detail: outcome.token }));
      }
    } catch {
      /* noop */
    }
    return { ok: true, token: outcome.token };
  } catch {
    return { ok: false, definitive: false };
  }
}

/**
 * Maneja un rechazo de autenticación del socket (UNAUTHORIZED) sin duplicar
 * lógica en cada componente:
 * 1. Corta los reintentos con el token muerto (evita el bucle).
 * 2. Intenta renovar con el refresh almacenado.
 * 3. Si renueva, reconecta con las credenciales actualizadas.
 * 4. Si el refresh es definitivamente inválido, delega el logout.
 * 5. Si el fallo es transitorio, NO toca la sesión: el polling cubre y el
 *    reintento queda para la próxima vez que la app vuelva a primer plano.
 * No forma bucles por construcción: cada rama termina en reconexión con
 * token fresco, logout o espera pasiva.
 */
export async function handleSocketUnauthorized(params: {
  apiBase: string;
  storageKey: string;
  socket: ReconnectableSocket;
  timeoutMs?: number;
  isActive?: () => boolean;
  onStatus?: (status: 'reconnecting' | 'idle') => void;
  onLoggedOut?: () => void;
}): Promise<'reconnected' | 'logged-out' | 'deferred'> {
  try {
    params.socket.disconnect();
  } catch {
    /* noop */
  }
  const outcome = await refreshStoredSessionForSocket({
    apiBase: params.apiBase,
    storageKey: params.storageKey,
    timeoutMs: params.timeoutMs,
  });
  const active = params.isActive ? params.isActive() : true;
  if (!active) return 'deferred';
  if (outcome.ok) {
    try {
      (params.socket as { auth: unknown }).auth = { token: outcome.token };
      params.socket.connect();
      return 'reconnected';
    } catch {
      try {
        params.onStatus?.('idle');
      } catch {
        /* noop */
      }
      return 'deferred';
    }
  }
  if (outcome.definitive) {
    try {
      params.onLoggedOut?.();
    } catch {
      /* noop */
    }
    return 'logged-out';
  }
  try {
    params.onStatus?.('reconnecting');
  } catch {
    /* noop */
  }
  return 'deferred';
}

export async function requestJson<T>(params: {
  apiBase: string;
  path: string;
  token?: string;
  options?: RequestInit;
  fallbackMessage?: string;
  timeoutMs?: number;
  retry?: {
    attempts?: number;
    backoffMs?: number;
  };
  refreshConfig?: RefreshConfig;
}): Promise<T> {
  const attempts = Math.max(0, params.retry?.attempts ?? 2);
  const backoffMs = Math.max(0, params.retry?.backoffMs || 350);
  const timeoutMs = Math.max(0, params.timeoutMs ?? 15_000);
  let lastError: unknown;
  const hasBody = params.options?.body !== undefined;
  const useRequestCache = !hasBody && params.options?.cache === 'force-cache';
  const cacheKey = useRequestCache ? getCacheKey(params.apiBase, params.path) : '';
  let currentToken = params.token;
  // Se activa cuando el refresh se intentó pero falló por causa transitoria
  // (red/timeout/5xx): en ese caso NO se debe cerrar la sesión, solo reportar
  // un error reintentable para que la UI reintente sin desloguear.
  let refreshTransientFailure = false;
  let refreshAttempted = false;
  let refreshedCredential: string | undefined;
  const refreshConfig = params.refreshConfig ?? defaultRefreshConfig;
  const requestSessionId = refreshConfig?.storageKey && typeof window !== 'undefined'
    ? readLocalStorageValue(`${refreshConfig.storageKey}.sessionId`)
    : null;
  let staleCredentialRetried = false;
  const sessionRequest = !!params.token && !/^\/auth\/(?:login|complete-register|reset-password|sms-otp|refresh)(?:[/?]|$)/.test(params.path);

  if (cacheKey) {
    const entry = requestCache.get(cacheKey);
    if (entry && Date.now() - entry.ts < CACHE_TTL) {
      return entry.data as T;
    }
  }

  // Renovación anticipada:
  // - con interacción reciente, para no prolongar sesiones inactivas;
  // - si el access token ya venció/está por vencer, para evitar ráfagas de
  //   401 al abrir la app y reconectar sockets con un token caducado.
  const storedBeforeRequest = sessionRequest && refreshConfig?.storageKey && currentToken
    ? readStoredSession(refreshConfig.storageKey)
    : null;
  const storedTokenNearExpiry = Boolean(
    storedBeforeRequest &&
    storedBeforeRequest.tokenExpiresAt !== null &&
    Date.now() + 120_000 >= storedBeforeRequest.tokenExpiresAt,
  );
  const activityRefreshWanted = Boolean(
    sessionRequest && refreshConfig?.storageKey && currentToken &&
    hasRecentUserActivity() && needsActivityRefresh(refreshConfig.storageKey),
  );
  if (sessionRequest && refreshConfig?.storageKey && currentToken &&
      (activityRefreshWanted || storedTokenNearExpiry)) {
    const previousRefresh = resolveRefreshToken(refreshConfig);
    const matches = !refreshConfig.isCurrent || refreshConfig.isCurrent(currentToken, previousRefresh);
    if (matches) {
      if (activityRefreshWanted) {
        try {
          window.localStorage.setItem(`${refreshConfig.storageKey}.activityRefreshAttemptAt`, String(Date.now()));
        } catch { /* Cross-tab coordination still protects the refresh. */ }
      }
      const fresh = await ensureFreshAccessToken({
        apiBase: params.apiBase,
        storageKey: refreshConfig.storageKey,
        skewMs: 120_000,
        timeoutMs,
        force: activityRefreshWanted,
        isActive: () => true,
      });
      if (fresh.ok) {
        if (fresh.refreshed) {
          const applied = !refreshConfig.isCurrent || refreshConfig.isCurrent(fresh.token, fresh.refreshToken);
          if (!applied) throw new ApiRequestError({ message: 'La sesión cambió durante la solicitud.', kind: 'unknown' });
          refreshConfig.onRefreshed(fresh.token, fresh.refreshToken);
        }
        if (fresh.token && fresh.token !== currentToken) {
          const applied = !refreshConfig.isCurrent || refreshConfig.isCurrent(fresh.token, fresh.refreshToken);
          if (!applied) throw new ApiRequestError({ message: 'La sesión cambió durante la solicitud.', kind: 'unknown' });
          currentToken = fresh.token;
          refreshedCredential = fresh.refreshToken;
        }
        if (activityRefreshWanted) {
          try {
            window.localStorage.setItem(`${refreshConfig.storageKey}.activityRefreshAt`, String(Date.now()));
            window.localStorage.removeItem(`${refreshConfig.storageKey}.activityRefreshAttemptAt`);
          } catch { /* The session remains usable if storage is unavailable. */ }
        }
      } else {
        if (activityRefreshWanted) {
          try { window.localStorage.removeItem(`${refreshConfig.storageKey}.activityRefreshAttemptAt`); } catch { /* noop */ }
        }
        if (fresh.definitive &&
            (!refreshConfig.isCurrent || refreshConfig.isCurrent(currentToken, previousRefresh))) {
          refreshConfig.onRefreshFailed();
          throw new ApiRequestError({ message: 'Tu sesión expiró. Vuelve a iniciar sesión.', status: 401, kind: 'auth' });
        }
      }
    }
  }

  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetch(`${params.apiBase}${params.path}`, {
          ...params.options,
          headers: {
            ...(hasBody ? { 'content-type': 'application/json' } : {}),
            ...(currentToken ? { authorization: `Bearer ${currentToken}` } : {}),
            ...(params.options?.headers || {}),
          },
          cache: params.options?.cache ?? 'no-store',
          ...(params.options?.signal ? {} : { signal: controller.signal }),
        });
      } finally {
        clearTimeout(timer);
      }

      const refreshConfig = params.refreshConfig ?? defaultRefreshConfig;
      const sessionRequest = !!params.token && !/^\/auth\/(?:login|complete-register|reset-password|sms-otp|refresh)(?:[/?]|$)/.test(params.path);
      let staleSession = false;
      if (sessionRequest && refreshConfig?.isCurrent &&
          !refreshConfig.isCurrent(currentToken!, refreshedCredential ?? resolveRefreshToken(refreshConfig))) {
        staleSession = true;
      }
      // Otra solicitud de la misma sesión (p. ej. la reconciliación push justo
      // después de iniciar sesión) pudo rotar el access token mientras esta
      // respuesta estaba en vuelo. Reintenta una vez con el token más reciente
      // de la MISMA sesión; nunca adopta credenciales de otra sesión/cuenta.
      if (staleSession && !staleCredentialRetried &&
          refreshConfig?.storageKey && requestSessionId &&
          readLocalStorageValue(`${refreshConfig.storageKey}.sessionId`) === requestSessionId) {
        const latest = readStoredSession(refreshConfig.storageKey);
        if (latest.token && latest.token !== currentToken && latest.refreshToken) {
          staleCredentialRetried = true;
          currentToken = latest.token;
          refreshedCredential = latest.refreshToken;
          refreshConfig.onRefreshed(latest.token, latest.refreshToken);
          attempt -= 1;
          continue;
        }
      }
      if (!staleSession && !response.ok && response.status === 401 && sessionRequest && refreshConfig && !refreshAttempted) {
        refreshAttempted = true;
        const storedRefreshToken = resolveRefreshToken(refreshConfig);
        if (refreshConfig.isCurrent && !refreshConfig.isCurrent(currentToken!, storedRefreshToken)) {
          staleSession = true;
        } else if (!storedRefreshToken) {
          refreshConfig.onRefreshFailed();
        } else {
          const outcome = refreshConfig.storageKey
            ? await coordinatedRefresh(params.apiBase, refreshConfig.storageKey, currentToken!, storedRefreshToken, timeoutMs)
            : await refreshAccessToken(params.apiBase, storedRefreshToken, timeoutMs);
          const unchanged = !refreshConfig.isCurrent || refreshConfig.isCurrent(currentToken!, storedRefreshToken);
          const alreadyApplied = outcome.ok && refreshConfig.isCurrent?.(outcome.token, outcome.refreshToken);
          if (!unchanged && !alreadyApplied) {
            staleSession = true;
          } else if (outcome.ok) {
            refreshConfig.onRefreshed(outcome.token, outcome.refreshToken);
            currentToken = outcome.token;
            refreshedCredential = outcome.refreshToken;
            attempt -= 1;
            continue;
          } else if (outcome.definitive) {
            // Otra pestaña o contexto pudo rotar mientras tanto (la rotación
            // es single-use y el vuelo compartido solo cubre un contexto JS):
            // si lo almacenado cambió, reintentar UNA vez con el vigente antes
            // de sentenciar la sesión. Acotado: un solo reintento extra.
            const current = resolveRefreshToken(refreshConfig);
            if (!refreshConfig.isCurrent && current && current !== storedRefreshToken) {
              const retry = await refreshAccessToken(params.apiBase, current, timeoutMs);
               if (retry.ok) {
                 refreshConfig.onRefreshed(retry.token, retry.refreshToken);
                 currentToken = retry.token;
                 refreshedCredential = retry.refreshToken;
                 attempt -= 1;
                 continue;
              }
            }
            refreshConfig.onRefreshFailed();
          } else {
            refreshTransientFailure = true;
          }
        }
      }
      // Si la sesión cambió mientras una respuesta 5xx/4xx estaba en vuelo, no
      // ocultar el error real del servidor con un falso "cambió la sesión": así
      // el reintento transitorio (p. ej. 502 durante un despliegue) funciona.
      if (staleSession && (response.ok || response.status === 401)) {
        throw new ApiRequestError({ message: 'La sesión cambió durante la solicitud.', kind: 'unknown' });
      }

      const rawBody = await response.text();
      const payload = rawBody ? (JSON.parse(rawBody) as T | ApiErrorResponse) : null;

      if (!response.ok) {
        if (response.status === 401 && sessionRequest && !refreshTransientFailure) {
          if (refreshConfig && refreshedCredential &&
              (!refreshConfig.isCurrent || refreshConfig.isCurrent(currentToken!, refreshedCredential))) {
            refreshConfig.onRefreshFailed();
          }
          // Session no longer valid (e.g. user deleted): notify the app to log out.
          if (!refreshConfig) notifySessionExpired();
        }
        const fallback = params.fallbackMessage || 'No se pudo completar la solicitud.';
        if (response.status === 401 && refreshTransientFailure) {
          throw new ApiRequestError({
            message: 'Error de conexión. Intenta de nuevo.',
            status: response.status,
            kind: 'network',
            isTransient: true,
          });
        }
        const classification = classifyResponseError(response.status);

        throw new ApiRequestError({
          message: getApiErrorMessage(payload, fallback),
          code: getApiErrorCode(payload),
          status: response.status,
          kind: classification.kind,
          isTransient: classification.isTransient,
        });
      }

      // A 2xx can still carry a logical failure (success:false). Treat it as an
      // error so callers don't silently treat a failed request as success.
      if (payload && (payload as { success?: boolean }).success === false) {
        const fallback = params.fallbackMessage || 'No se pudo completar la solicitud.';
        const classification = classifyResponseError(response.status);
        throw new ApiRequestError({
          message: getApiErrorMessage(payload, fallback),
          code: getApiErrorCode(payload),
          status: response.status,
          kind: classification.kind,
          isTransient: classification.isTransient,
        });
      }

      if (cacheKey) {
        requestCache.set(cacheKey, { data: payload, ts: Date.now() });
        if (requestCache.size > 100) {
          const cutoff = Date.now() - CACHE_TTL * 2;
          for (const [k, v] of requestCache) {
            if (v.ts < cutoff) requestCache.delete(k);
          }
        }
      }
      return payload as T;
    } catch (error) {
      if (error instanceof SyntaxError) {
        lastError = new ApiRequestError({
          message: params.fallbackMessage || 'La respuesta del servidor no se pudo interpretar.',
          kind: 'server',
          isTransient: true,
        });
      } else if (error instanceof ApiRequestError) {
        lastError = error;
      } else if (error instanceof DOMException && error.name === 'AbortError') {
        lastError = new ApiRequestError({
          message: 'La solicitud excedio el tiempo esperado.',
          kind: 'timeout',
          isTransient: true,
        });
      } else {
        lastError = new ApiRequestError({
          message: params.fallbackMessage || 'No se pudo conectar con el servidor.',
          kind: 'network',
          isTransient: true,
        });
      }

      if (!isTransientRequestError(lastError) || attempt === attempts) {
        throw lastError;
      }

      await wait(backoffMs * (attempt + 1));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new ApiRequestError({
        message: params.fallbackMessage || 'No se pudo completar la solicitud.',
        kind: 'unknown',
      });
}

export type SubmitReviewPayload = {
  rating: number;
  comment?: string;
};

export type SubmitReviewResult = {
  ok: boolean;
  message?: string;
};

export async function submitReview(params: {
  apiBase: string;
  storageKey: string;
  orderId: string;
  payload: SubmitReviewPayload;
  getUser?: () => AuthUser | null;
  onTokenRefreshed?: (token: string, refreshToken?: string) => void;
  onSessionExpired?: () => void;
  timeoutMs?: number;
}): Promise<SubmitReviewResult> {
  const timeoutMs = Math.max(0, params.timeoutMs ?? 15_000);
  const session = readStoredSession(params.storageKey);
  const initialToken = session.token;
  const refreshToken = session.refreshToken;

  if (!initialToken) {
    params.onSessionExpired?.();
    return { ok: false, message: 'Tu sesión ha expirado. Inicia sesión de nuevo.' };
  }

  const doSubmit = (currentToken: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(`${params.apiBase}/customer/pedidos/${params.orderId}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${currentToken}`,
      },
      body: JSON.stringify(params.payload),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
  };

  const isTransientHttpStatus = (status: number) => status >= 500 || status === 0;

  let response: Response | null = null;
  let lastSubmitError = false;

  try {
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      const res = await doSubmit(initialToken);
      if (attempt < 2 && isTransientHttpStatus(res.status)) {
        await wait(400 * (attempt + 1));
        continue;
      }
      response = res;
      break;
    }
  } catch {
    lastSubmitError = true;
  }

  if (lastSubmitError || !response) {
    return { ok: false, message: 'Error de conexión. Intenta de nuevo.' };
  }

  // Igual que en requestJson: un refresh que falla por causa transitoria no
  // debe cerrar la sesión; solo un rechazo definitivo lo justifica.
  let refreshTransientFailure = false;
  let expectedSessionToken = initialToken;

  if (response.status === 401 && refreshToken) {
    const beforeRefresh = readStoredSession(params.storageKey);
    if (beforeRefresh.token !== initialToken || beforeRefresh.refreshToken !== refreshToken) {
      return { ok: false, message: 'La sesión cambió durante la solicitud.' };
    }
    const outcome = await coordinatedRefresh(params.apiBase, params.storageKey, initialToken, refreshToken, timeoutMs);
    const current = readStoredSession(params.storageKey);
    const unchanged = current.token === initialToken && current.refreshToken === refreshToken;
    const alreadyApplied = outcome.ok && current.token === outcome.token && current.refreshToken === outcome.refreshToken;
    if (!unchanged && !alreadyApplied) {
      return { ok: false, message: 'La sesión cambió durante la solicitud.' };
    }
    if (outcome.ok) {
      const newToken = outcome.token;
      const newRefreshToken = outcome.refreshToken;
      const user = params.getUser?.() || session.user;
      if (user) {
        persistStoredSession({
          storageKey: params.storageKey,
          apiBase: params.apiBase,
          token: newToken,
          refreshToken: newRefreshToken,
          user,
        });
      }
      params.onTokenRefreshed?.(newToken, newRefreshToken);
      expectedSessionToken = newToken;
      response = await doSubmit(newToken);
    } else if (!outcome.definitive) {
      // Fallo transitorio (red/timeout/5xx): no desloguear; el 401 original se
      // reporta abajo como error reintentable.
      refreshTransientFailure = true;
    }
  }

  let body: { success?: boolean; error?: { code?: string; message?: string } } | null = null;
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as { success?: boolean; error?: { code?: string; message?: string } };
    }
  } catch {
    // Non-JSON body — fall back to generic message
  }

  if (readStoredSession(params.storageKey).token !== expectedSessionToken) {
    return { ok: false, message: 'La sesión cambió durante la solicitud.' };
  }
  if (response.ok && body?.success !== false) {
    return { ok: true };
  }

  // Idempotencia: si la reseña ya existe (409), el pedido ya fue calificado con éxito.
  if (response.status === 409 && body?.error?.code === 'REVIEW_ALREADY_EXISTS') {
    return { ok: true };
  }

  if (response.status === 401) {
    const current = readStoredSession(params.storageKey);
    if (current.token !== expectedSessionToken) {
      return { ok: false, message: 'La sesión cambió durante la solicitud.' };
    }
    if (!refreshTransientFailure) {
      params.onSessionExpired?.();
      return { ok: false, message: 'Tu sesión ha expirado. Inicia sesión de nuevo.' };
    }
    return { ok: false, message: 'No se pudo guardar tu calificación. Intenta de nuevo.' };
  }

  return {
    ok: false,
    message: body?.error?.message || 'No se pudo guardar tu calificación. Intenta de nuevo.',
  };
}

export function convertImageFileToDataUrl(
  file: File,
  maxWidth: number,
  maxHeight: number,
  quality: number,
  maxBytes?: number,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    (async () => {
      try {
        const isHeic = /\.heic$/i.test(file.name) || /^image\/heic/i.test(file.type);
        const isHeif = /\.heif$/i.test(file.name) || /^image\/heif/i.test(file.type);

        let blobToProcess: Blob = file;

        if (isHeic || isHeif) {
          const heic2anyModule = await import('heic2any');
          const converted = await heic2anyModule.default({
            blob: file,
            toType: 'image/jpeg',
            quality,
          });
          blobToProcess = Array.isArray(converted) ? converted[0] : converted;
        }

        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const scale = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) { reject(new Error('Could not get canvas context')); return; }
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/jpeg', quality);
            if (maxBytes && dataUrl.length > maxBytes) {
              reject(new Error(`La imagen comprimida excede el límite de ${Math.round(maxBytes / 1024 / 1024 * 10) / 10}MB. Intenta con una imagen más pequeña.`));
              return;
            }
            resolve(dataUrl);
          };
          img.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
          img.src = reader.result as string;
        };
        reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
        reader.readAsDataURL(blobToProcess);
      } catch (e) {
        reject(e instanceof Error ? e : new Error('Error al procesar la imagen.'));
      }
    })();
  });
}

export async function uploadMediaAsset(params: {
  apiBase: string;
  token: string;
  kind: UploadAssetKind;
  source: string;
  fileName?: string;
  fallbackMessage?: string;
  fallbackToSource?: boolean;
}): Promise<{
  url: string;
  publicId: string;
  provider: 'cloudinary' | 'memory' | 'inline';
  deliveryType?: 'upload';
}> {
  try {
    const payload = await requestJson<UploadAssetResponse>({
      apiBase: params.apiBase,
      path: '/uploads/images',
      token: params.token,
      options: {
        method: 'POST',
        body: JSON.stringify({
          kind: params.kind,
          source: params.source,
          ...(params.fileName ? { fileName: params.fileName } : {}),
        }),
      },
      fallbackMessage: params.fallbackMessage || 'No se pudo subir la imagen.',
      timeoutMs: 60_000,
      retry: {
        attempts: 1,
        backoffMs: 400,
      },
    });

    return {
      url: payload.data.url,
      publicId: payload.data.publicId,
      provider: payload.data.provider,
      deliveryType: payload.data.deliveryType,
    };
  } catch (error) {
    if (
      params.fallbackToSource &&
      params.source.startsWith('data:') &&
      error instanceof ApiRequestError &&
      error.code === 'MEDIA_PROVIDER_NOT_CONFIGURED'
    ) {
      return {
        url: params.source,
        publicId: '',
        provider: 'inline',
      };
    }

    throw error;
  }
}
