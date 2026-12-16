import { webcrypto } from 'crypto';
import { createRestaurantSessionV2Store, SessionStoreEnvironment } from '../../../shared/src/restaurant-session-v2-store';
import { createRestaurantSessionV2Coordinator } from '../../../web-restaurant/src/lib/restaurant-session-v2-coordinator';
import { createRestaurantSessionV2Http, RestaurantSessionChangedError } from '../../../web-restaurant/src/lib/restaurant-session-v2-http';

const response = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const login = (id: string) => ({ status: 200, body: { success: true, data: { token: `access-${id}`, refreshToken: `refresh-${id}`, user: { id } } } });
const rotated = { success: true, data: { token: 'access-2', refreshToken: 'refresh-2' } };
const invalid = { success: false, error: { code: 'INVALID_REFRESH_TOKEN' } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function fixture(fetcher: typeof fetch) {
  const values = new Map<string, string>();
  let tail: Promise<unknown> = Promise.resolve();
  const env = {
    storage: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => { values.set(k, v); },
      removeItem: (k: string) => { values.delete(k); },
    },
    locks: { request: (_name: string, _options: unknown, fn: () => unknown) => {
      const next = tail.then(fn); tail = next.catch(() => undefined); return next;
    } },
    crypto: webcrypto,
  } as unknown as SessionStoreEnvironment;
  const store = createRestaurantSessionV2Store(env);
  const coordinator = createRestaurantSessionV2Coordinator(store);
  const closed = jest.fn();
  return { store, coordinator, closed, http: createRestaurantSessionV2Http({ apiBase: '/api', coordinator, fetch: fetcher, onClosed: closed }) };
}

describe('adaptador real de sesión y HTTP', () => {
  it('renueva ante 401 con contrato exacto y reintenta con el nuevo token', async () => {
    const fetcher = jest.fn(async (url: any, init: any) => {
      if (url === '/api/auth/refresh') {
        const body = JSON.parse(init.body);
        expect(body).toEqual({ refreshToken: 'refresh-1', operation: expect.any(String), activity: false });
        expect(Buffer.from(body.operation, 'base64url')).toHaveLength(32);
        return response(200, rotated);
      }
      return response(new Headers(init.headers).get('Authorization') === 'Bearer access-1' ? 401 : 200);
    });
    const f = fixture(fetcher as any);
    const initial = await f.store.login(async () => login('1'));
    expect((await f.http.request('/orders')).status).toBe(200);
    expect(f.store.read()).toMatchObject({ generation: initial!.generation, token: 'access-2', refresh: 'refresh-2', pending: null });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('reutiliza la operación persistida tras perder la respuesta y conserva errores ambiguos', async () => {
    const bodies: any[] = [];
    const fetcher = jest.fn(async (url: any, init: any) => {
      if (url !== '/api/auth/refresh') return response(401);
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) throw new Error('respuesta perdida');
      if (bodies.length === 2) return response(401, { success: false });
      return response(200, rotated);
    });
    const f = fixture(fetcher as any);
    await f.store.login(async () => login('1'));
    await expect(f.http.request('/orders')).rejects.toThrow('respuesta perdida');
    await expect(f.http.request('/orders')).rejects.toThrow('Ambiguous refresh response');
    expect(f.store.read()?.pending?.operationId).toBe(bodies[0].operation);
    // El segundo 401 de la petición reintentada cierra únicamente la revisión renovada.
    expect((await f.http.request('/orders')).status).toBe(401);
    expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
    expect(f.store.read()).toBeNull();
    expect(f.closed).toHaveBeenCalledTimes(1);
  });

  it('distingue revocación definitiva de resultados obsoletos', async () => {
    const f = fixture(jest.fn().mockResolvedValueOnce(response(401)).mockResolvedValueOnce(response(401, invalid)));
    const initial = (await f.store.login(async () => login('1')))!;
    expect((await f.http.request('/orders')).status).toBe(401);
    expect(f.store.read()).toBeNull();
    expect(f.closed).toHaveBeenCalledWith(initial);
    expect(await f.coordinator.refresh(initial.generation, jest.fn())).toEqual({ status: 'stale' });
  });

  it('descarta un rechazo tardío tras reemplazo y no cierra la nueva sesión', async () => {
    const gate = deferred<Response>(); const entered = deferred<void>();
    const fetcher = jest.fn(async (url: any) => {
      if (url === '/api/auth/refresh') { entered.resolve(); return gate.promise; }
      return response(401);
    });
    const f = fixture(fetcher as any);
    const initial = (await f.store.login(async () => login('1')))!;
    const request = f.http.request('/orders');
    await entered.promise;
    const replacement = await f.store.login(async () => login('3'));
    gate.resolve(response(401, invalid));
    await expect(request).rejects.toBeInstanceOf(RestaurantSessionChangedError);
    expect(f.store.read()).toEqual(replacement);
    expect(await f.coordinator.closeIfCurrent(initial)).toBe(false);
    expect(f.closed).not.toHaveBeenCalled();
  });

  it('compara revisión atómicamente y conserva sesión en logout offline', async () => {
    const fetcher = jest.fn(async (url: any, init: any) => {
      expect(url).toBe('/api/auth/logout');
      expect(JSON.parse(init.body)).toEqual({ refreshToken: 'refresh-2' });
      throw new Error('offline');
    });
    const f = fixture(fetcher as any);
    const initial = (await f.store.login(async () => login('1')))!;
    const renewed = await f.coordinator.refresh(initial.generation, async () => ({ status: 200, body: rotated }));
    expect(renewed.status).toBe('refreshed');
    expect(await f.coordinator.closeIfCurrent(initial)).toBe(false);
    const current = f.store.read();
    await expect(f.http.logout()).rejects.toThrow('offline');
    expect(f.store.read()).toEqual(current);
    expect(f.closed).not.toHaveBeenCalled();
  });
});
