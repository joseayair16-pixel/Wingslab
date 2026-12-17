import { hasRecentUserActivity } from '../../../shared/src/user-activity';

/** HTTP aislado: el coordinador es responsable de serializar y persistir las
 * operaciones, incluso entre pestañas. No utiliza la sesión ni el cliente v1. */
export interface RestaurantHttpSession {
  generation: string;
  revision: string;
  token: string;
  tokenExpiresAt?: number;
}

type AuthReply = { status: number; body: unknown };
const ACTIVITY_REFRESH_INTERVAL_MS = 15 * 60_000;
const ACTIVITY_REFRESH_RETRY_MS = 60_000;
const activityRefreshKey = (generation: string) => `wingslab:restaurant:v2:activityRefreshAt:${generation}`;
const activityRefreshAttemptKey = (generation: string) => `wingslab:restaurant:v2:activityRefreshAttemptAt:${generation}`;
function activityRefreshDue(generation: string): boolean {
  try {
    const value = Number(window.localStorage.getItem(activityRefreshKey(generation)));
    if (Number.isFinite(value) && value > 0 && Date.now() - value < ACTIVITY_REFRESH_INTERVAL_MS) return false;
    const attempted = Number(window.localStorage.getItem(activityRefreshAttemptKey(generation)));
    return !Number.isFinite(attempted) || attempted <= 0 || Date.now() - attempted >= ACTIVITY_REFRESH_RETRY_MS;
  } catch { return false; }
}
function markActivityRefresh(generation: string): void {
  try {
    window.localStorage.setItem(activityRefreshKey(generation), String(Date.now()));
    window.localStorage.removeItem(activityRefreshAttemptKey(generation));
  } catch { /* Session storage is optional. */ }
}
function markActivityRefreshAttempt(generation: string): void {
  try { window.localStorage.setItem(activityRefreshAttemptKey(generation), String(Date.now())); } catch { /* Best-effort retry throttle. */ }
}
export interface RestaurantHttpCoordinator<S extends RestaurantHttpSession> {
  read(): S | null | Promise<S | null>;
  /** Compara identidad de familia, no la revisión que cambia al renovar. */
  sameIdentity(a: S, b: S): boolean;
  /** "closed" solo si el rechazo definitivo cerró atómicamente esta familia. */
  refresh(generation: string, send: (input: { refreshToken: string; operation: string }) => Promise<AuthReply>): Promise<
    { status: 'refreshed'; session: S } | { status: 'closed' } | { status: 'stale' }
  >;
  logout(generation: string, send: (input: { refreshToken: string }) => Promise<AuthReply>): Promise<boolean>;
  /** Debe comparar y cerrar atómicamente generación Y revisión. */
  closeIfCurrent(snapshot: S): Promise<boolean>;
}

export class RestaurantSessionChangedError extends Error {
  constructor() { super('La sesión cambió durante la petición'); this.name = 'RestaurantSessionChangedError'; }
}
export class RestaurantSessionMissingError extends Error {
  constructor() { super('No hay sesión de restaurante'); this.name = 'RestaurantSessionMissingError'; }
}

export function createRestaurantSessionV2Http<S extends RestaurantHttpSession>(options: {
  apiBase: string;
  coordinator: RestaurantHttpCoordinator<S>;
  fetch?: typeof fetch;
  authTimeoutMs?: number;
  /** Se invoca solo tras cierre confirmado; el receptor debe comprobar identidad
   * antes de aplicar cualquier efecto asíncrono a su propia interfaz. */
  onClosed?: (snapshot: S) => void;
}) {
  const { coordinator } = options;
  const send = options.fetch ?? globalThis.fetch.bind(globalThis);
  const base = options.apiBase.replace(/\/+$/, '');
  const inflight = new Map<string, ReturnType<RestaurantHttpCoordinator<S>['refresh']>>();
  const url = (path: string) => {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Se requiere una ruta relativa al API');
    return base + path;
  };
  async function auth(path: string, body: unknown): Promise<AuthReply> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, options.authTimeoutMs ?? 15000));
    try {
      const response = await send(url(path), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(path === '/auth/refresh'
          ? { ...(body as Record<string, unknown>), activity: hasRecentUserActivity() }
          : body), signal: controller.signal,
      });
      let parsed: unknown = null;
      try { parsed = await response.json(); } catch (error) {
        if (controller.signal.aborted) throw error;
      }
      return { status: response.status, body: parsed };
    } finally {
      clearTimeout(timer);
    }
  }
  async function current(snapshot: S): Promise<S> {
    const value = await coordinator.read();
    if (!value || !coordinator.sameIdentity(snapshot, value)) throw new RestaurantSessionChangedError();
    return value;
  }
  async function renew(snapshot: S): Promise<S | null> {
    // Una respuesta 401 tardía de una revisión anterior no debe rotar de nuevo.
    const latest = await current(snapshot);
    if (latest.revision !== snapshot.revision && latest.token !== snapshot.token) return latest;
    const key = snapshot.generation;
    let pending = inflight.get(key);
    if (!pending) {
      pending = coordinator.refresh(key, input => auth('/auth/refresh', input));
      inflight.set(key, pending);
      const task = pending;
      void task.finally(() => { if (inflight.get(key) === task) inflight.delete(key); }).catch(() => {});
    }
    const result = await pending;
    if (result.status === 'refreshed') {
      await current(snapshot);
      if (!coordinator.sameIdentity(snapshot, result.session)) throw new RestaurantSessionChangedError();
      if (hasRecentUserActivity()) markActivityRefresh(snapshot.generation);
      return result.session;
    }
    // Otro coordinador puede haber aplicado el resultado antes que éste.
    const after = await coordinator.read();
    if (after && !coordinator.sameIdentity(snapshot, after)) throw new RestaurantSessionChangedError();
    if (after && after.token !== snapshot.token) return after;
    if (!after && result.status === 'closed') options.onClosed?.(snapshot);
    return null;
  }
  async function request(path: string, init: RequestInit = {}, expectedGeneration?: string): Promise<Response> {
    const snapshot = await coordinator.read();
    if (!snapshot) throw new RestaurantSessionMissingError();
    if (expectedGeneration && snapshot.generation !== expectedGeneration) throw new RestaurantSessionChangedError();
    if (typeof ReadableStream !== 'undefined' && init.body instanceof ReadableStream)
      throw new Error('El cuerpo debe poder reutilizarse para reintentar autenticación');
    const perform = (session: S) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${session.token}`);
      return send(url(path), { ...init, headers });
    };
    let session = snapshot;
    const expiresAt = session.tokenExpiresAt;
    const expiringSoon = typeof expiresAt === 'number' && Date.now() + 120_000 >= expiresAt;
    // Un access token ya vencido se renueva antes de lanzar la petición para
    // evitar 401 innecesarios al cargar el panel. Si no hay interacción
    // reciente, el refresh viaja con activity=false y no prolonga la sesión.
    const expired = typeof expiresAt === 'number' && Date.now() >= expiresAt;
    const recentActivity = hasRecentUserActivity();
    if (expired || (recentActivity && (activityRefreshDue(session.generation) || expiringSoon))) {
      if (recentActivity && activityRefreshDue(session.generation)) markActivityRefreshAttempt(session.generation);
      const fresh = await renew(session);
      if (!fresh) throw new RestaurantSessionMissingError();
      session = fresh;
    }
    let response = await perform(session);
    await current(snapshot);
    if (response.status !== 401) return response;
    const refreshed = await renew(session);
    if (!refreshed) return response;
    await current(snapshot);
    response = await perform(refreshed);
    await current(snapshot);
    if (response.status === 401 && await coordinator.closeIfCurrent(refreshed)) options.onClosed?.(refreshed);
    return response;
  }
  async function logout(expectedGeneration?: string): Promise<boolean> {
    const snapshot = await coordinator.read();
    if (!snapshot) return false;
    if (expectedGeneration && snapshot.generation !== expectedGeneration) throw new RestaurantSessionChangedError();
    return coordinator.logout(snapshot.generation, input => auth('/auth/logout', input));
  }
  return {
    request,
    logout,
    forGeneration: (generation: string) => ({
      request: (path: string, init?: RequestInit) => request(path, init, generation),
    }),
  };
}
