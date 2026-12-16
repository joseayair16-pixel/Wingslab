/** Coordinador aislado: todos los escritores deben compartir esta clave y Web Lock.
 * La operación de refresh es secreta; no registrarla ni divulgarla. */
export const RESTAURANT_SESSION_V2_KEY = 'wingslab.restaurant.session.v2';
export const RESTAURANT_SESSION_V2_LOCK = 'wingslab.restaurant.session.v2.lock';

export interface SessionCredentials {
  token: string;
  refresh: string;
  usuario: Record<string, unknown>;
  /** Solo programación de renovación; nunca autorización. */
  tokenExpiresAt?: number;
}
export interface RestaurantSessionV2 extends SessionCredentials {
  version: 2;
  generation: string; // Identidad estable de la familia local.
  revision: string; // Cambia en cada escritura de la sesión.
  pending: { operationId: string } | null;
}
export interface SessionStoreEnvironment {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  locks: Pick<LockManager, 'request'>;
  crypto: Pick<Crypto, 'getRandomValues'>;
}
type Reply = { status: number; body: unknown };
type RecordV2 = { version: 2; intent: string; session: RestaurantSessionV2 | null };
const hex = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const object = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const credentials = (v: unknown): v is SessionCredentials => object(v) &&
  typeof v.token === 'string' && v.token.length > 0 && typeof v.refresh === 'string' &&
  v.refresh.length > 0 && object(v.usuario);
/** expiresIn del servidor manda; el JWT exp solo se usa para programar. */
function expiryFrom(data: Record<string, any>, token: string): number | undefined {
  if (typeof data.expiresIn === 'number' && data.expiresIn > 0) return Date.now() + data.expiresIn * 1000;
  try {
    const part = token.split('.')[1];
    const exp = part ? (JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number }).exp : undefined;
    return typeof exp === 'number' ? exp * 1000 : undefined;
  } catch { return undefined; }
}

function validOperation(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(v)) return false;
  try {
    const decoded = atob(v.replace(/-/g, '+').replace(/_/g, '/') + '=');
    return decoded.length === 32 && btoa(decoded).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === v;
  } catch { return false; }
}

export function createRestaurantSessionV2Store(env: SessionStoreEnvironment) {
  function random(): Uint8Array {
    if (!env.crypto || typeof env.crypto.getRandomValues !== 'function') throw new Error('Secure randomness unavailable');
    return env.crypto.getRandomValues(new Uint8Array(32));
  }
  const id = () => Array.from(random(), b => b.toString(16).padStart(2, '0')).join('');
  const operation = () => btoa(String.fromCharCode(...random())).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function load(): RecordV2 | null {
    const raw = env.storage.getItem(RESTAURANT_SESSION_V2_KEY);
    if (raw === null) return null;
    let v: any;
    try { v = JSON.parse(raw); } catch { throw new Error('Invalid session record'); }
    const s = v?.session;
    if (!object(v) || v.version !== 2 || !hex(v.intent) || !(s === null ||
        (object(s) && s.version === 2 && hex(s.generation) && hex(s.revision) &&
          (s.pending === null || (object(s.pending) && validOperation(s.pending.operationId))) && credentials(s)))) {
      throw new Error('Invalid session record');
    }
    return v as RecordV2;
  }
  const save = (v: RecordV2) => env.storage.setItem(RESTAURANT_SESSION_V2_KEY, JSON.stringify(v));
  const read = () => load()?.session ?? null;
  function locked<T>(fn: () => T): Promise<T> {
    if (!env.locks || typeof env.locks.request !== 'function') return Promise.reject(new Error('Web Locks unavailable'));
    return env.locks.request(RESTAURANT_SESSION_V2_LOCK, { mode: 'exclusive' }, fn);
  }
  /** Reserva la intención antes de invocar la red; una intención posterior la invalida. */
  async function login(send: () => Promise<Reply>): Promise<RestaurantSessionV2 | null> {
    const intent = await locked(() => {
      const prior = load();
      const next = id();
      save({ version: 2, intent: next, session: prior?.session ?? null });
      return next;
    });
    const reply = await send();
    const data = object(reply.body) && reply.body.success === true && object(reply.body.data) ? reply.body.data : null;
    if (reply.status !== 200 || !data || !credentials({ token: data.token, refresh: data.refreshToken, usuario: data.user })) {
      throw new Error('Invalid login response');
    }
    return locked(() => {
      const current = load();
      if (!current || current.intent !== intent) return null;
      const session: RestaurantSessionV2 = { version: 2, generation: id(), revision: id(), token: data.token,
        refresh: data.refreshToken, usuario: data.user, pending: null,
        tokenExpiresAt: expiryFrom(data, data.token) };
      save({ ...current, session });
      return session;
    });
  }
  /** Cancela también logins en vuelo, incluso si todavía no existe sesión. */
  async function cancelLogin(): Promise<void> {
    await locked(() => { const current = load(); save({ version: 2, intent: id(), session: current?.session ?? null }); });
  }
  async function close(generation: string): Promise<boolean> {
    return locked(() => {
      const current = load();
      if (!current || current.session?.generation !== generation) return false;
      save({ version: 2, intent: id(), session: null });
      return true;
    });
  }
  async function closeIfCurrent(snapshot: Pick<RestaurantSessionV2, 'generation' | 'revision'>): Promise<boolean> {
    return locked(() => {
      const current = load();
      if (!current?.session || current.session.generation !== snapshot.generation ||
          current.session.revision !== snapshot.revision) return false;
      save({ version: 2, intent: id(), session: null });
      return true;
    });
  }
  async function refreshResult(generation: string, send: (input: { refreshToken: string; operation: string }) => Promise<Reply>): Promise<
    { status: 'refreshed'; session: RestaurantSessionV2 } | { status: 'closed' } | { status: 'stale' }
  > {
    const reserved = await locked(() => {
      const current = load();
      const session = current?.session;
      if (!current || !session || session.generation !== generation) return null;
      if (session.pending) return session;
      const next = { ...session, revision: id(), pending: { operationId: operation() } };
      save({ ...current, session: next });
      return next;
    });
    if (!reserved || !reserved.pending) return { status: 'stale' };
    const reply = await send({ refreshToken: reserved.refresh, operation: reserved.pending.operationId });
    const invalid = reply.status === 401 && object(reply.body) && reply.body.success === false &&
      object(reply.body.error) && reply.body.error.code === 'INVALID_REFRESH_TOKEN';
    const data = object(reply.body) && reply.body.success === true && object(reply.body.data) ? reply.body.data : null;
    if (!invalid && (reply.status !== 200 || !data || typeof data.token !== 'string' || !data.token ||
        typeof data.refreshToken !== 'string' || !data.refreshToken)) throw new Error('Ambiguous refresh response');
    return locked(() => {
      const current = load();
      const session = current?.session;
      if (!current || !session || session.generation !== generation || session.revision !== reserved.revision ||
          session.pending?.operationId !== reserved.pending!.operationId) return { status: 'stale' } as const;
      if (invalid) { save({ ...current, session: null }); return { status: 'closed' } as const; }
      const next: RestaurantSessionV2 = { ...session, revision: id(), token: data!.token, refresh: data!.refreshToken,
        tokenExpiresAt: expiryFrom(data!, data!.token), pending: null };
      save({ ...current, session: next });
      return { status: 'refreshed', session: next } as const;
    });
  }
  async function refresh(generation: string, send: (input: { refreshToken: string; operation: string }) => Promise<Reply>): Promise<RestaurantSessionV2 | null> {
    const result = await refreshResult(generation, send);
    return result.status === 'refreshed' ? result.session : null;
  }
  /** Conserva la sesión si no se confirma la revocación remota. */
  async function logout(generation: string, send: (input: { refreshToken: string }) => Promise<Reply>): Promise<boolean> {
    const historical = await locked(() => {
      const current = load();
      if (!current || current.session?.generation !== generation) return null;
      const token = current.session.refresh;
      save({ ...current, intent: id() });
      return token;
    });
    if (!historical) return false;
    const reply = await send({ refreshToken: historical });
    if (reply.status !== 200 || !object(reply.body) || reply.body.success !== true) throw new Error('Ambiguous logout response');
    await locked(() => {
      const current = load();
      if (current?.session?.generation === generation) {
        save({ ...current, session: null });
      }
    });
    return true;
  }
  return { read, login, cancelLogin, refresh, refreshResult, close, closeIfCurrent, logout };
}
