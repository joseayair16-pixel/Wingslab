import { createRestaurantSessionV2Socket, RestaurantSocketSnapshot } from '../../../web-restaurant/src/lib/restaurant-session-v2-socket';

function setup() {
  let session: RestaurantSocketSnapshot | null = { generation: 'a', revision: '1', token: 'old' };
  const sockets: Array<{
    handlers: Record<string, (...args: any[]) => void>;
    connect: jest.Mock; disconnect: jest.Mock; off: jest.Mock;
  }> = [];
  const read = jest.fn(() => session);
  const refresh = jest.fn<Promise<RestaurantSocketSnapshot | null>, [string]>();
  const close = jest.fn(async (snapshot: RestaurantSocketSnapshot) => {
    if (session?.generation === snapshot.generation && session.revision === snapshot.revision && session.token === snapshot.token) session = null;
  });
  const createSocket = jest.fn((_token: string) => {
    const handlers: Record<string, (...args: any[]) => void> = {};
    const socket = {
      handlers,
      on: jest.fn((event: string, fn: (...args: any[]) => void) => { handlers[event] = fn; }),
      off: jest.fn((event: string, fn: (...args: any[]) => void) => {
        if (handlers[event] === fn) delete handlers[event];
      }),
      connect: jest.fn(),
      disconnect: jest.fn(),
    };
    sockets.push(socket);
    return socket;
  });
  const adapter = createRestaurantSessionV2Socket({ read, refresh, close, createSocket });
  return { adapter, sockets, refresh, close, createSocket, read, set: (s: RestaurantSocketSnapshot | null) => { session = s; } };
}

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('adaptador socket v2 aislado', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  it('conecta con snapshot y limpia todos los listeners al desconectar', () => {
    const t = setup();
    t.adapter.connect();
    expect(t.createSocket).toHaveBeenCalledWith('old');
    expect(t.sockets[0].connect).toHaveBeenCalledTimes(1);
    t.adapter.disconnect();
    expect(t.sockets[0].off).toHaveBeenCalledTimes(4);
    expect(t.sockets[0].handlers).toEqual({});
    expect(t.sockets[0].disconnect).toHaveBeenCalledTimes(1);
  });

  it('renueva expired una sola vez y no entra en bucle', async () => {
    const t = setup();
    const next = { generation: 'a', revision: '2', token: 'new' };
    t.refresh.mockImplementation(async () => { t.set(next); return next; });
    t.adapter.connect();
    t.sockets[0].handlers['auth:session']({ reason: 'expired' });
    await flush();
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(t.createSocket).toHaveBeenLastCalledWith('new');
    t.sockets[1].handlers['auth:session']({ reason: 'expired' });
    await flush();
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(t.close).not.toHaveBeenCalled();
  });

  it('renueva ante un rechazo de autenticación al conectar', async () => {
    const t = setup();
    const next = { generation: 'a', revision: '2', token: 'new' };
    t.refresh.mockImplementation(async () => { t.set(next); return next; });
    t.adapter.connect();
    t.sockets[0].handlers.connect_error({ message: 'UNAUTHORIZED' });
    await flush();
    expect(t.refresh).toHaveBeenCalledTimes(1);
    expect(t.createSocket).toHaveBeenLastCalledWith('new');
  });

  it('cierra condicionalmente una revocación confirmada', async () => {
    const t = setup();
    t.adapter.connect();
    t.sockets[0].handlers['auth:session']({ reason: 'revoked' });
    await flush();
    expect(t.close).toHaveBeenCalledWith({ generation: 'a', revision: '1', token: 'old' });
    expect(t.read()).toBeNull();
  });

  it('ignora eventos tardíos incluso si se conserva una referencia al listener', async () => {
    const t = setup();
    t.adapter.connect();
    const late = t.sockets[0].handlers['auth:session'];
    t.set({ generation: 'b', revision: '1', token: 'other' });
    t.adapter.connect();
    late({ reason: 'revoked' });
    late({ reason: 'expired' });
    await flush();
    expect(t.close).not.toHaveBeenCalled();
    expect(t.refresh).not.toHaveBeenCalled();
    expect(t.sockets[1].disconnect).not.toHaveBeenCalled();
  });

  it('no reconecta si cambia la sesión o se desconecta durante refresh', async () => {
    for (const cancel of ['replacement', 'disconnect']) {
      const t = setup();
      let resolve!: (s: RestaurantSocketSnapshot | null) => void;
      t.refresh.mockReturnValue(new Promise(r => { resolve = r; }));
      t.adapter.connect();
      t.sockets[0].handlers['auth:session']({ reason: 'expired' });
      if (cancel === 'replacement') t.set({ generation: 'b', revision: '1', token: 'other' });
      else t.adapter.disconnect();
      resolve({ generation: 'a', revision: '2', token: 'new' });
      await flush();
      expect(t.createSocket).toHaveBeenCalledTimes(1);
      expect(t.close).not.toHaveBeenCalled();
    }
  });

  it('conserva sesión ante offline y reintenta con espera', async () => {
    const t = setup();
    t.refresh.mockRejectedValue(new Error('offline'));
    t.adapter.connect();
    t.sockets[0].handlers['auth:session']({ reason: 'expired' });
    await flush();
    expect(t.read()?.token).toBe('old');
    expect(t.close).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(20000);
    expect(t.createSocket).toHaveBeenCalledTimes(2);
    t.sockets[1].handlers.connect_error({ message: 'AUTH_VALIDATION_ERROR' });
    expect(t.sockets[1].disconnect).toHaveBeenCalledTimes(1);
    expect(t.close).not.toHaveBeenCalled();
  });

  it('detiene el socket si cambia la revisión antes de un evento', () => {
    const t = setup();
    t.adapter.connect();
    t.set({ generation: 'a', revision: '2', token: 'new' });
    t.sockets[0].handlers['auth:session']({ reason: 'revoked' });
    expect(t.close).not.toHaveBeenCalled();
    expect(t.sockets[0].disconnect).toHaveBeenCalledTimes(1);
  });

  it('reconcilia el socket al cambiar el registro sin esperar un evento de control', () => {
    const t = setup();
    t.adapter.connect();
    const oldHandler = t.sockets[0].handlers['auth:session'];
    t.set({ generation: 'a', revision: '2', token: 'new' });
    t.adapter.synchronize();
    expect(t.sockets[0].disconnect).toHaveBeenCalledTimes(1);
    expect(t.createSocket).toHaveBeenLastCalledWith('new');
    oldHandler({ reason: 'revoked' });
    expect(t.close).not.toHaveBeenCalled();
    expect(t.sockets[1].disconnect).not.toHaveBeenCalled();
    t.adapter.disconnect();
  });

  it('programa reconexión si el token rota mientras llega un evento', async () => {
    const t = setup();
    t.adapter.connect();
    t.set({ generation: 'a', revision: '2', token: 'new' });
    t.sockets[0].handlers['auth:session']({ reason: 'expired' });
    await jest.advanceTimersByTimeAsync(20000);
    expect(t.createSocket).toHaveBeenLastCalledWith('new');
    expect(t.refresh).not.toHaveBeenCalled();
    t.adapter.disconnect();
  });

  it('respeta el backoff cuando terminan solicitudes HTTP durante una caída', async () => {
    const t = setup();
    t.adapter.connect();
    t.sockets[0].handlers.connect_error({ message: 'offline' });
    t.adapter.synchronize();
    t.adapter.synchronize();
    expect(t.createSocket).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(20000);
    expect(t.createSocket).toHaveBeenCalledTimes(2);
    t.adapter.disconnect();
  });
});
