import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { clearDriverSession, driverSessionReplaced, ensureDriverSession, getDriverProfile, loginDriver, logoutDriver, migrateLegacyDriverSession, readDriverSession } from './driver-session';
import { getWingslabApiUrl, hasRecentUserActivity } from '@sadel/shared';

jest.mock('@sadel/shared', () => ({ getWingslabApiUrl: () => 'https://api.example.test/api', hasRecentUserActivity: jest.fn(() => false) }));

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
    key: index => [...values.keys()][index] ?? null,
  };
}

afterEach(() => { jest.restoreAllMocks(); });

describe('driver account session', () => {
  it('logs in using the configured API and stores only token and expiration', async () => {
    const store = storage();
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { token: 'driver-token', expiresIn: 3600 } }), { status: 200 }),
    );
    const session = await loginDriver(' 5512345678 ', 'secret-password', store);
    expect(fetchMock).toHaveBeenCalledWith(`${getWingslabApiUrl().replace(/\/$/, '')}/auth/wingslab-driver/login`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ phone: '5512345678', password: 'secret-password' }),
      redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store',
    }));
    expect(readDriverSession(store)).toEqual(session);
    expect(JSON.stringify(store.getItem(store.key(0)!))).not.toContain('secret-password');
    clearDriverSession(store);
    expect(readDriverSession(store)).toBeNull();
  });

  it('removes expired and malformed sessions', () => {
    const store = storage();
    store.setItem('wingslab_driver_account_session', JSON.stringify({ token: 'old', expiresAt: 100 }));
    expect(readDriverSession(store, 100)).toBeNull();
    expect(store.length).toBe(0);
    store.setItem('wingslab_driver_account_session', '{bad');
    expect(readDriverSession(store)).toBeNull();
    expect(store.length).toBe(0);
  });

  it('detecta reemplazos por token o vencimiento, incluso cuando vence la sesión anterior', () => {
    const store = storage();
    const previous = { token: 'old', expiresAt: Date.now() + 1000 };
    store.setItem('wingslab_driver_account_session', JSON.stringify(previous));
    expect(driverSessionReplaced(store, previous)).toBe(false);
    for (const replacement of [
      { token: 'new', expiresAt: Date.now() + 60000 },
      { token: 'old', expiresAt: Date.now() + 60000 },
    ]) {
      store.setItem('wingslab_driver_account_session', JSON.stringify(replacement));
      expect(driverSessionReplaced(store, previous)).toBe(true);
      expect(readDriverSession(store)).toEqual(replacement);
    }
    clearDriverSession(store);
    expect(driverSessionReplaced(store, previous)).toBe(false);
  });

  it('un temporizador antiguo no invalida ni redirige una sesión reemplazada', () => {
    jest.useFakeTimers();
    try {
      const store = storage();
      const previous = { token: 'old', expiresAt: Date.now() + 1000 };
      const replacement = { token: 'new', expiresAt: Date.now() + 60000 };
      const redirect = jest.fn();
      store.setItem('wingslab_driver_account_session', JSON.stringify(previous));
      setTimeout(() => {
        if (driverSessionReplaced(store, previous)) return;
        clearDriverSession(store);
        redirect();
      }, 1000);
      store.setItem('wingslab_driver_account_session', JSON.stringify(replacement));
      jest.advanceTimersByTime(1000);
      expect(readDriverSession(store)).toEqual(replacement);
      expect(redirect).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('verifies the bearer token with me and rejects unauthorized responses', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, data: { user: { name: 'Ana' } } }), { status: 200 }),
    ).mockResolvedValueOnce(new Response('', { status: 401 }));
    const session = { token: 'driver-token', expiresAt: Date.now() + 10000 };
    expect((await getDriverProfile(session)).user.name).toBe('Ana');
    expect(fetchMock).toHaveBeenCalledWith(`${getWingslabApiUrl().replace(/\/$/, '')}/auth/wingslab-driver/me`, expect.objectContaining({
      headers: { Authorization: 'Bearer driver-token' },
      redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store',
    }));
    await expect(getDriverProfile(session)).rejects.toMatchObject({ status: 401 });
  });

  it('does not store failed login responses', async () => {
    const store = storage();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 429 }));
    await expect(loginDriver('5512345678', 'password', store)).rejects.toMatchObject({ status: 429 });
    expect(store.length).toBe(0);
  });

  it('rejects invalid phone numbers and missing passwords without sending a request', async () => {
    const store = storage();
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    for (const phone of ['', '123456789', '55123456789', '55-1234-5678', 'a@b.com']) {
      await expect(loginDriver(phone, 'password', store)).rejects.toThrow('teléfono de 10 dígitos');
    }
    await expect(loginDriver('5512345678', '', store)).rejects.toThrow('contraseña');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.length).toBe(0);
  });
});

describe('renewable driver sessions', () => {
  const key = 'wingslab_driver_account_session';
  const firstRefresh = 'A'.repeat(43);
  const secondRefresh = 'B'.repeat(43);
  let previousNavigator: PropertyDescriptor | undefined;
  let queue: Promise<unknown>;
  beforeEach(() => {
    queue = Promise.resolve();
    previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      locks: { request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => {
        const next = queue.then(callback, callback);
        queue = next.catch(() => {});
        return next;
      } },
    } });
  });
  afterEach(() => {
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
    jest.mocked(hasRecentUserActivity).mockReturnValue(false);
  });
  const initial = () => ({ token: 'old', expiresAt: Date.now() - 1, refreshToken: firstRefresh,
    refreshExpiresAt: Date.now() + 60_000, sessionKey: 'family' });

  it('retains expired access, rotates once across competing callers and never stores passwords', async () => {
    const store = storage();
    const session = initial();
    store.setItem(key, JSON.stringify(session));
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true, data: { token: 'new', expiresIn: 900, refreshToken: secondRefresh },
    }), { status: 200 }));
    const [a, b] = await Promise.all([ensureDriverSession(store, session), ensureDriverSession(store, session)]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readDriverSession(store)).toEqual(a);
    expect(a.refreshToken).toBe(secondRefresh);
  });

  it('extends a brief active visit even while the driver access token is fresh', async () => {
    jest.mocked(hasRecentUserActivity).mockReturnValue(true);
    const store = storage();
    const session = { ...initial(), expiresAt: Date.now() + 10 * 60_000 };
    store.setItem(key, JSON.stringify(session));
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true, data: { token: 'new', expiresIn: 900, refreshToken: secondRefresh },
    }), { status: 200 }));
    const refreshed = await ensureDriverSession(store, session);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string).activity).toBe(true);
    expect(store.getItem(`${key}.activityRefreshAt`)).toBeDefined();
    expect(refreshed.refreshToken).toBe(secondRefresh);
  });

  it('serializes logout behind rotation and revokes the updated family', async () => {
    const store = storage();
    const session = initial();
    store.setItem(key, JSON.stringify(session));
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      success: true, data: { token: 'new', expiresIn: 900, refreshToken: secondRefresh },
    }), { status: 200 })).mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await Promise.all([ensureDriverSession(store, session), logoutDriver(store, session)]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ refreshToken: secondRefresh });
    expect(readDriverSession(store)).toBeNull();
  });

  it('preserves credentials on temporary failures and clears only a confirmed unauthorized refresh', async () => {
    const store = storage();
    const session = initial();
    store.setItem(key, JSON.stringify(session));
    jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(ensureDriverSession(store, session)).rejects.toThrow();
    expect(readDriverSession(store)).toEqual(session);
    await expect(ensureDriverSession(store, session)).rejects.toMatchObject({ status: 401 });
    expect(readDriverSession(store)).toBeNull();
  });

  it('fails closed without cross-tab locking and migrates legacy storage without overwriting a persistent session', async () => {
    const store = storage(), tab = storage();
    const session = initial();
    store.setItem(key, JSON.stringify(session));
    tab.setItem(key, JSON.stringify({ token: 'legacy', expiresAt: Date.now() + 60000 }));
    migrateLegacyDriverSession(store, tab);
    expect(readDriverSession(store)).toEqual(session);
    expect(tab.getItem(key)).toBeNull();
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    await expect(ensureDriverSession(store, session)).rejects.toMatchObject({ status: 0 });
    expect(readDriverSession(store)).toEqual(session);
  });

  it('accepts the old backend contract as a nonrenewable legacy session and clears it locally', async () => {
    const store = storage();
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true, data: { token: 'legacy-access', expiresIn: 3600 },
    }), { status: 200 }));
    const session = await loginDriver('5512345678', 'password', store);
    expect(session.refreshToken).toBeUndefined();
    expect(await ensureDriverSession(store, session)).toEqual(session);
    await logoutDriver(store, session);
    expect(readDriverSession(store)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
