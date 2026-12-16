jest.mock('@sadel/shared', () => ({ getWingslabApiUrl: () => '/api', hasRecentUserActivity: () => false }));
import { ensureDriverSession, readDriverSession } from '../../../web-customer/src/lib/driver-session';

describe('cliente repartidor: vigencia renovada', () => {
  const key = 'wingslab_driver_account_session';
  const values = new Map<string, string>();
  const storage = {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  } as Storage;
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const oldFetch = globalThis.fetch;

  beforeEach(() => {
    values.clear();
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      locks: { request: async (_name: string, _options: unknown, fn: () => unknown) => fn() },
    } });
  });
  afterEach(() => {
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator);
    else delete (globalThis as any).navigator;
    globalThis.fetch = oldFetch;
  });

  it('conserva la nueva fecha de refresh entregada por el servidor', async () => {
    const initial = { token: 'old', expiresAt: Date.now() - 1, refreshToken: 'A'.repeat(43),
      refreshExpiresAt: Date.now() + 60000, sessionKey: 'session' };
    storage.setItem(key, JSON.stringify(initial));
    const nextExpiry = Date.now() + 29 * 86400000;
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: {
      token: 'new', expiresIn: 900, refreshToken: 'B'.repeat(43), refreshExpiresAt: new Date(nextExpiry).toISOString(),
    } }), { status: 200 }));
    const updated = await ensureDriverSession(storage, initial);
    expect(updated.refreshExpiresAt).toBe(nextExpiry);
    expect(readDriverSession(storage)?.refreshExpiresAt).toBe(nextExpiry);
  });

  it('conserva el sucesor sin alargar la fecha si la fecha nueva es inválida', async () => {
    const initial = { token: 'old', expiresAt: Date.now() - 1, refreshToken: 'A'.repeat(43),
      refreshExpiresAt: Date.now() + 60000, sessionKey: 'session' };
    storage.setItem(key, JSON.stringify(initial));
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: {
      token: 'new', expiresIn: 900, refreshToken: 'B'.repeat(43), refreshExpiresAt: 'invalid',
    } }), { status: 200 }));
    await ensureDriverSession(storage, initial);
    expect(readDriverSession(storage)?.refreshToken).toBe('B'.repeat(43));
    expect(readDriverSession(storage)?.refreshExpiresAt).toBe(initial.refreshExpiresAt);
  });
});
