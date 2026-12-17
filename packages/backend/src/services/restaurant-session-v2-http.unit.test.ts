import { createRestaurantSessionV2Http, RestaurantHttpCoordinator, RestaurantHttpSession, RestaurantSessionChangedError } from '../../../web-restaurant/src/lib/restaurant-session-v2-http';
import * as userActivity from '../../../shared/src/user-activity';

type Session = RestaurantHttpSession & { refresh: string };
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

function fixture(fetcher: typeof fetch) {
  let session: Session | null = { generation: 'a', revision: '1', token: 'old', refresh: 'refresh-old' };
  const closed = jest.fn();
  const coordinator: RestaurantHttpCoordinator<Session> = {
    read: () => session,
    sameIdentity: (a, b) => a.generation === b.generation,
    refresh: async (generation, send) => {
      const before = session;
      if (!before || before.generation !== generation) return { status: 'stale' };
      const response = await send({ refreshToken: before.refresh, operation: 'operation' });
      if (!session || session.generation !== generation || session.revision !== before.revision) return { status: 'stale' };
      const body = response.body as any;
      if (response.status === 401 && body?.error?.code === 'INVALID_REFRESH_TOKEN') {
        session = null;
        return { status: 'closed' };
      }
      if (response.status !== 200 || !body?.success || !body.data?.token || !body.data?.refreshToken) throw new Error('ambiguous');
      session = { ...before, revision: '2', token: body.data.token, refresh: body.data.refreshToken };
      return { status: 'refreshed', session };
    },
    closeIfCurrent: async snapshot => {
      if (!session || session.generation !== snapshot.generation || session.revision !== snapshot.revision) return false;
      session = null;
      return true;
    },
    logout: async (generation, send) => {
      const before = session;
      if (!before || before.generation !== generation) return false;
      const result = await send({ refreshToken: before.refresh });
      if (result.status !== 200 || !(result.body as any)?.success) throw new Error('ambiguous');
      if (session?.generation === generation) session = null;
      return true;
    },
  };
  return {
    http: createRestaurantSessionV2Http({ apiBase: '/api/', coordinator, fetch: fetcher, onClosed: closed }),
    get: () => session, set: (s: Session | null) => { session = s; }, closed, coordinator,
  };
}

describe('fachada HTTP v2 aislada', () => {
  afterEach(() => jest.restoreAllMocks());

  it('renueva antes de vencer solo tras interacción reciente', async () => {
    jest.spyOn(userActivity, 'hasRecentUserActivity').mockReturnValue(true);
    const fetcher = jest.fn()
      .mockResolvedValueOnce(reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } }))
      .mockResolvedValueOnce(reply(200));
    const f = fixture(fetcher);
    f.set({ generation: 'a', revision: '1', token: 'old', refresh: 'refresh-old',
      tokenExpiresAt: Date.now() + 60000 });
    expect((await f.http.request('/orders')).status).toBe(200);
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/refresh');
    expect(JSON.parse(fetcher.mock.calls[0][1].body).activity).toBe(true);
    expect(new Headers(fetcher.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer new');
  });

  it('prolonga una visita breve con token aún válido y limita renovaciones por familia', async () => {
    jest.spyOn(userActivity, 'hasRecentUserActivity').mockReturnValue(true);
    const values = new Map<string, string>();
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    } } });
    try {
      const fetcher = jest.fn()
        .mockResolvedValueOnce(reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } }))
        .mockResolvedValueOnce(reply(200));
      const f = fixture(fetcher);
      f.set({ generation: 'a', revision: '1', token: 'old', refresh: 'refresh-old',
        tokenExpiresAt: Date.now() + 10 * 60_000 });
      expect((await f.http.request('/orders')).status).toBe(200);
      expect(fetcher.mock.calls[0][0]).toBe('/api/auth/refresh');
      expect(JSON.parse(fetcher.mock.calls[0][1].body).activity).toBe(true);
      expect(values.has('wingslab:restaurant:v2:activityRefreshAt:a')).toBe(true);
    } finally {
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('un sondeo sin interacción no fuerza renovación anticipada', async () => {
    jest.spyOn(userActivity, 'hasRecentUserActivity').mockReturnValue(false);
    const fetcher = jest.fn().mockResolvedValue(reply(200));
    const f = fixture(fetcher);
    f.set({ generation: 'a', revision: '1', token: 'old', refresh: 'refresh-old',
      tokenExpiresAt: Date.now() + 60000 });
    expect((await f.http.request('/orders')).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe('/api/orders');
  });

  it('renueva antes de pedir si el token ya venció, sin marcar actividad reciente', async () => {
    jest.spyOn(userActivity, 'hasRecentUserActivity').mockReturnValue(false);
    const fetcher = jest.fn()
      .mockResolvedValueOnce(reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } }))
      .mockResolvedValueOnce(reply(200));
    const f = fixture(fetcher);
    f.set({ generation: 'a', revision: '1', token: 'old', refresh: 'refresh-old',
      tokenExpiresAt: Date.now() - 1 });
    expect((await f.http.request('/orders')).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/refresh');
    expect(JSON.parse(fetcher.mock.calls[0][1].body).activity).toBe(false);
    expect(fetcher.mock.calls[1][0]).toBe('/api/orders');
    expect(new Headers(fetcher.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer new');
  });

  it('comparte un solo refresh anticipado entre las cargas iniciales concurrentes', async () => {
    jest.spyOn(userActivity, 'hasRecentUserActivity').mockReturnValue(false);
    const gate = deferred<Response>();
    const fetcher = jest.fn(async (url: any, init: any) => {
      if (url === '/api/auth/refresh') return gate.promise;
      return reply(new Headers(init.headers).get('Authorization') === 'Bearer old' ? 401 : 200);
    });
    const f = fixture(fetcher as any);
    f.set({ generation: 'a', revision: '1', token: 'old', refresh: 'refresh-old',
      tokenExpiresAt: Date.now() - 1 });
    const requests = ['/api/orders', '/api/profile'].map(path => f.http.request(path));
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(fetcher.mock.calls.filter(c => c[0] === '/api/auth/refresh')).toHaveLength(1);
    gate.resolve(reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } }));
    expect((await Promise.all(requests)).map(response => response.status)).toEqual([200, 200]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('comparte refresh entre 401 concurrentes y reintenta cada petición una vez', async () => {
    const gate = deferred<Response>();
    const fetcher = jest.fn(async (url: any, init: any) => {
      if (url === '/api/auth/refresh') return gate.promise;
      return reply(new Headers(init.headers).get('Authorization') === 'Bearer old' ? 401 : 200);
    });
    const f = fixture(fetcher as any);
    const a = f.http.request('/orders', { method: 'POST', body: '{}' });
    const b = f.http.request('/orders');
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(fetcher.mock.calls.filter(c => c[0] === '/api/auth/refresh')).toHaveLength(1);
    const refresh = fetcher.mock.calls.find(c => c[0] === '/api/auth/refresh')!;
    expect(JSON.parse(refresh[1].body)).toEqual({ refreshToken: 'refresh-old', operation: 'operation', activity: false });
    gate.resolve(reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } }));
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('no repite mutaciones por 500 ni por error de red', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce(reply(503)).mockRejectedValueOnce(new Error('network'));
    const f = fixture(fetcher);
    expect((await f.http.request('/orders', { method: 'POST' })).status).toBe(503);
    await expect(f.http.request('/orders', { method: 'POST' })).rejects.toThrow('network');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(f.get()?.token).toBe('old');
  });

  it('preserva la sesión si refresh falla o devuelve 503', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(reply(503));
    const f = fixture(fetcher);
    await expect(f.http.request('/orders')).rejects.toThrow('ambiguous');
    expect(f.get()?.token).toBe('old');
    expect(f.closed).not.toHaveBeenCalled();
  });

  it('limita la lectura de un refresh que nunca termina y preserva la sesión', async () => {
    jest.useFakeTimers();
    try {
      const fetcher = jest.fn(async (url: any, init: any) => {
        if (url !== '/api/auth/refresh') return reply(401);
        return { status: 200, json: () => new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }) } as Response;
      });
      const f = fixture(fetcher as any);
      const http = createRestaurantSessionV2Http({ apiBase: '/api', coordinator: f.coordinator,
        fetch: fetcher as any, authTimeoutMs: 25, onClosed: f.closed });
      const request = http.request('/orders').catch(error => error);
      await jest.runAllTimersAsync();
      expect((await request).name).toBe('AbortError');
      expect(f.get()?.token).toBe('old');
      expect(f.closed).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('informa cierre definitivo y también cierra condicionalmente tras segundo 401', async () => {
    const invalid = fixture(jest.fn().mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(
      reply(401, { success: false, error: { code: 'INVALID_REFRESH_TOKEN' } })));
    expect((await invalid.http.request('/orders')).status).toBe(401);
    expect(invalid.get()).toBeNull();
    expect(invalid.closed).toHaveBeenCalledTimes(1);
    const second = fixture(jest.fn().mockResolvedValueOnce(reply(401)).mockResolvedValueOnce(
      reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } })).mockResolvedValueOnce(reply(401)));
    expect((await second.http.request('/orders')).status).toBe(401);
    expect(second.get()).toBeNull();
    expect(second.closed).toHaveBeenCalledTimes(1);
  });

  it('descarta respuestas de otra identidad y nunca cierra la nueva sesión', async () => {
    const gate = deferred<Response>();
    const f = fixture(jest.fn().mockReturnValue(gate.promise));
    const request = f.http.request('/orders');
    await new Promise<void>(resolve => setImmediate(resolve));
    f.set({ generation: 'b', revision: '1', token: 'other', refresh: 'other' });
    gate.resolve(reply(401));
    await expect(request).rejects.toBeInstanceOf(RestaurantSessionChangedError);
    expect(f.get()?.generation).toBe('b');
    expect(f.closed).not.toHaveBeenCalled();
  });

  it('una acción iniciada por otra sesión no envía un segundo paso con la sesión nueva', async () => {
    const fetcher = jest.fn().mockResolvedValue(reply(200));
    const f = fixture(fetcher);
    const bound = f.http.forGeneration('a');
    expect((await bound.request('/first')).status).toBe(200);
    f.set({ generation: 'b', revision: '1', token: 'other', refresh: 'other' });
    await expect(bound.request('/second', { method: 'POST' })).rejects.toBeInstanceOf(RestaurantSessionChangedError);
    await expect(f.http.logout('a')).rejects.toBeInstanceOf(RestaurantSessionChangedError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('el transporte vinculado admite renovaciones de la misma familia', async () => {
    const fetcher = jest.fn().mockResolvedValue(reply(200));
    const f = fixture(fetcher);
    const bound = f.http.forGeneration('a');
    f.set({ generation: 'a', revision: '2', token: 'renewed', refresh: 'next' });
    expect((await bound.request('/orders')).status).toBe(200);
    expect(new Headers(fetcher.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer renewed');
  });

  it('un 401 tardío usa el token ya renovado sin iniciar otro refresh', async () => {
    const gate = deferred<Response>();
    const fetcher = jest.fn().mockReturnValueOnce(gate.promise).mockResolvedValueOnce(reply(200));
    const f = fixture(fetcher);
    const request = f.http.request('/orders');
    await new Promise<void>(resolve => setImmediate(resolve));
    f.set({ generation: 'a', revision: '2', token: 'new', refresh: 'next' });
    gate.resolve(reply(401));
    expect((await request).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new Headers(fetcher.mock.calls[1][1].headers).get('Authorization')).toBe('Bearer new');
  });

  it('no aplica un refresh que termina después de cambiar identidad', async () => {
    const gate = deferred<Response>();
    const fetcher = jest.fn().mockResolvedValueOnce(reply(401)).mockReturnValueOnce(gate.promise);
    const f = fixture(fetcher);
    const request = f.http.request('/orders');
    await new Promise<void>(resolve => setImmediate(resolve));
    f.set({ generation: 'b', revision: '1', token: 'other', refresh: 'other' });
    gate.resolve(reply(200, { success: true, data: { token: 'new', refreshToken: 'next' } }));
    await expect(request).rejects.toBeInstanceOf(RestaurantSessionChangedError);
    expect(f.get()?.generation).toBe('b');
    expect(f.closed).not.toHaveBeenCalled();
  });

  it('logout usa el contrato real y preserva una identidad posterior', async () => {
    const gate = deferred<Response>();
    const fetcher = jest.fn().mockReturnValue(gate.promise);
    const f = fixture(fetcher);
    const result = f.http.logout();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/logout');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ refreshToken: 'refresh-old' });
    f.set({ generation: 'b', revision: '1', token: 'other', refresh: 'other' });
    gate.resolve(reply(200, { success: true }));
    await expect(result).resolves.toBe(true);
    expect(f.get()?.generation).toBe('b');
  });
});
