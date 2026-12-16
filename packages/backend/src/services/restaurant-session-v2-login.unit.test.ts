import { webcrypto } from 'crypto';
import { createRestaurantSessionV2Store, SessionStoreEnvironment } from '../../../shared/src/restaurant-session-v2-store';
import { createRestaurantSessionV2Login } from '../../../web-restaurant/src/lib/restaurant-session-v2-login';

function fixture(fetcher: typeof fetch) {
  const values = new Map<string, string>();
  let tail: Promise<unknown> = Promise.resolve();
  const store = createRestaurantSessionV2Store({
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    },
    locks: { request: (_name: string, _options: unknown, fn: () => unknown) => {
      const next = tail.then(fn); tail = next.catch(() => undefined); return next;
    } },
    crypto: webcrypto,
  } as unknown as SessionStoreEnvironment);
  return { store, values, login: createRestaurantSessionV2Login({ apiBase: '/api/', store, fetch: fetcher }) };
}
const reply = (role = 'RESTAURANT') => new Response(JSON.stringify({
  success: true, data: { token: 'access', refreshToken: 'refresh', user: { id: 'user', role } },
}), { status: 200 });

describe('preparación inactiva de login restaurante V2', () => {
  it('usa el endpoint exclusivo y persiste solo la clave V2', async () => {
    const fetcher = jest.fn().mockResolvedValue(reply());
    const f = fixture(fetcher);
    const session = await f.login.login('123', 'password');
    expect(fetcher).toHaveBeenCalledWith('/api/auth/restaurant-login', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ phone: '123', password: 'password' }),
    }));
    expect(f.login.read()).toEqual(session);
    expect([...f.values.keys()]).toEqual(['wingslab.restaurant.session.v2']);
    expect(f.login.isCurrent(session!.generation)).toBe(true);
  });

  it('rechaza otro rol sin reemplazar la familia actual', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply('CUSTOMER'));
    const f = fixture(fetcher);
    const session = await f.login.login('123', 'password');
    await expect(f.login.login('456', 'password')).rejects.toThrow('Invalid restaurant identity');
    expect(f.login.read()).toEqual(session);
  });

  it('cancelar invalida una respuesta tardía y el verificador detecta reemplazo', async () => {
    let resolve!: (value: Response) => void;
    const fetcher = jest.fn().mockResolvedValueOnce(reply())
      .mockImplementationOnce(() => new Promise<Response>(r => { resolve = r; }))
      .mockResolvedValueOnce(reply());
    const f = fixture(fetcher);
    const first = (await f.login.login('123', 'password'))!;
    const pending = f.login.login('456', 'password');
    await new Promise<void>(r => setImmediate(r));
    await f.login.cancel();
    resolve(reply());
    expect(await pending).toBeNull();
    expect(f.login.isCurrent(first.generation)).toBe(true);
    await f.login.login('789', 'password');
    expect(f.login.isCurrent(first.generation)).toBe(false);
  });

  it('no queda esperando indefinidamente una respuesta de login incompleta', async () => {
    jest.useFakeTimers();
    try {
      const fetcher = jest.fn(async (_url: unknown, init: any) => ({
        status: 200,
        json: () => new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
      })) as unknown as typeof fetch;
      const f = fixture(fetcher);
      const login = createRestaurantSessionV2Login({ apiBase: '/api', store: f.store, fetch: fetcher, timeoutMs: 25 });
      const result = login.login('123', 'password').catch(error => error);
      await jest.runAllTimersAsync();
      expect((await result).name).toBe('AbortError');
      expect(login.read()).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
