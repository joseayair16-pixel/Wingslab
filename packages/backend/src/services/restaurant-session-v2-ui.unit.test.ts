import { webcrypto } from 'crypto';
import { createRestaurantSessionV2Store, SessionStoreEnvironment } from '../../../shared/src/restaurant-session-v2-store';
import { createRestaurantSessionV2Ui } from '../../../web-restaurant/src/lib/restaurant-session-v2-ui';
import { attachRestaurantSessionV2UiSocket } from '../../../web-restaurant/src/lib/restaurant-session-v2-ui-socket';
import { createRestaurantSessionV2Socket } from '../../../web-restaurant/src/lib/restaurant-session-v2-socket';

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
  return { store, ui: createRestaurantSessionV2Ui({ apiBase: '/api', store, fetch: fetcher }) };
}
const reply = (id: string) => new Response(JSON.stringify({
  success: true, data: { token: `token-${id}`, refreshToken: `refresh-${id}`, user: { id, role: 'RESTAURANT' } },
}), { status: 200 });

describe('ciclo de vida inactivo de UI restaurante v2', () => {
  it('hidrata, notifica cambios de pestaña y no expone el refresh a la vista', async () => {
    const f = fixture(jest.fn().mockResolvedValue(reply('a')));
    const listener = jest.fn();
    const unsubscribe = f.ui.subscribe(listener);
    const session = await f.ui.login('123', 'password');
    expect(session).toMatchObject({ token: 'token-a', usuario: { id: 'a' } });
    expect(session).not.toHaveProperty('refresh');
    expect(f.ui.read()).toEqual(session);
    listener.mockClear();
    f.ui.onStorage({ key: 'unrelated' });
    expect(listener).not.toHaveBeenCalled();
    f.ui.onStorage({ key: 'wingslab.restaurant.session.v2' });
    expect(listener).toHaveBeenCalledWith(session);
    unsubscribe();
    f.ui.onStorage({ key: null });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('conserva la sesión al fallar logout y publica cierre confirmado', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce(reply('a'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const f = fixture(fetcher);
    const initial = await f.ui.login('123', 'password');
    await expect(f.ui.logout()).rejects.toThrow('offline');
    expect(f.ui.read()).toEqual(initial);
    expect(await f.ui.logout()).toBe(true);
    expect(f.ui.read()).toBeNull();
  });

  it('ejecuta login, recuperación HTTP y cierre con la misma identidad', async () => {
    const fetcher = jest.fn()
      .mockResolvedValueOnce(reply('a'))
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: {
        token: 'token-renewed', refreshToken: 'refresh-renewed',
      } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const f = fixture(fetcher);
    const listener = jest.fn();
    f.ui.subscribe(listener);
    const initial = (await f.ui.login('123', 'password'))!;
    expect((await f.ui.request('/restaurant-panel/pedidos')).status).toBe(200);
    expect(f.ui.read()).toMatchObject({ generation: initial.generation, token: 'token-renewed' });
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'token-renewed' }));
    expect(await f.ui.logout()).toBe(true);
    expect(f.ui.read()).toBeNull();
    expect(listener).toHaveBeenLastCalledWith(null);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/api/auth/restaurant-login', '/api/restaurant-panel/pedidos', '/api/auth/refresh',
      '/api/restaurant-panel/pedidos', '/api/auth/logout',
    ]);
  });

  it('el cierre tardío de una familia anterior no oculta la nueva', async () => {
    let finish!: (response: Response) => void;
    const fetcher = jest.fn().mockResolvedValueOnce(reply('a'))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(reply('b'));
    const f = fixture(fetcher);
    await f.ui.login('123', 'password');
    const logout = f.ui.logout();
    await new Promise<void>(resolve => setImmediate(resolve));
    const next = await f.ui.login('456', 'password');
    finish(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await logout;
    expect(f.ui.read()).toEqual(next);
  });

  it('sincroniza socket en hidratación, escrituras locales y eventos storage, y lo desconecta al desmontar', async () => {
    const f = fixture(jest.fn().mockResolvedValue(reply('a')));
    const synchronize = jest.fn();
    const disconnect = jest.fn();
    const socket = { synchronize, disconnect } as unknown as ReturnType<typeof createRestaurantSessionV2Socket>;
    const detach = attachRestaurantSessionV2UiSocket(f.ui, socket);
    expect(synchronize).toHaveBeenCalledTimes(1);
    await f.ui.login('123', 'password');
    f.ui.onStorage({ key: 'wingslab.restaurant.session.v2' });
    expect(synchronize).toHaveBeenCalledTimes(3);
    detach();
    expect(disconnect).toHaveBeenCalledTimes(1);
    f.ui.synchronize();
    expect(synchronize).toHaveBeenCalledTimes(3);
  });
});
