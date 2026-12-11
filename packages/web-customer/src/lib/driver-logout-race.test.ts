import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { logoutDriver, readDriverSession } from './driver-session';

jest.mock('@sadel/shared', () => ({ getWingslabApiUrl: () => 'https://api.example.test/api' }));

const key = 'wingslab_driver_account_session';
function storage(): Storage {
  const map = new Map<string, string>();
  return { get length() { return map.size; }, clear: () => map.clear(),
    getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); },
    removeItem: k => { map.delete(k); }, key: i => [...map.keys()][i] ?? null };
}
const session = () => ({ token: 'test-access', expiresAt: Date.now() + 60000,
  refreshToken: 'A'.repeat(43), refreshExpiresAt: Date.now() + 3600000, sessionKey: 'family-a' });

afterEach(() => { jest.restoreAllMocks(); Reflect.deleteProperty(globalThis, 'navigator'); });

describe('logout interleavings', () => {
  it('preserves a different session installed while remote logout is pending', async () => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      locks: { request: async (_name: string, _options: object, callback: () => Promise<void>) => callback() },
    } });
    const store = storage();
    const old = session();
    const replacement = { ...old, token: 'replacement', sessionKey: 'family-b' };
    store.setItem(key, JSON.stringify(old));
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      store.setItem(key, JSON.stringify(replacement));
      return new Response('{}', { status: 200 });
    });
    await logoutDriver(store, old);
    expect(readDriverSession(store)).toEqual(replacement);
  });

  it('retains credentials if remote logout fails and does not silently claim success', async () => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      locks: { request: async (_name: string, _options: object, callback: () => Promise<void>) => callback() },
    } });
    const store = storage();
    const current = session();
    store.setItem(key, JSON.stringify(current));
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    await expect(logoutDriver(store, current)).rejects.toThrow('offline');
    expect(readDriverSession(store)).toEqual(current);
  });
});
