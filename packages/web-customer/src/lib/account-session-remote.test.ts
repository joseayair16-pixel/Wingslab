import { createSocketSessionHandler, logoutStoredSession, persistStoredSession, readStoredSession, refreshStoredSessionForSocket } from '../../../shared/src/web';

const key = 'test.session';
const api = 'https://api.test';
const user = { id: 'a', name: 'Test', role: 'CUSTOMER' } as any;
let data: Record<string, string>;
let tail: Promise<unknown>;

function login(token = 'access', refreshToken = 'refresh') {
  persistStoredSession({ storageKey: key, apiBase: api, token, refreshToken, user, replaceRefreshToken: true });
}

beforeEach(() => {
  data = {};
  tail = Promise.resolve();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => data[k] ?? null,
      setItem: (k: string, v: string) => { data[k] = String(v); },
      removeItem: (k: string) => { delete data[k]; },
    },
    dispatchEvent: () => true,
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request: (_name: string, fn: () => Promise<unknown>) => {
      const result = tail.then(fn);
      tail = result.catch(() => {});
      return result;
    },
  } } });
  login();
});

afterEach(() => { jest.restoreAllMocks(); });

test('logout revoca una sola vez y conserva la sesión si falla la red', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ok: true } as Response);
  await expect(logoutStoredSession(api, key, 'access')).rejects.toThrow();
  expect(readStoredSession(key).refreshToken).toBe('refresh');
  await expect(logoutStoredSession(api, key, 'access')).resolves.toBe('closed');
  expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ refreshToken: 'refresh' });
  await expect(logoutStoredSession(api, key, 'access')).resolves.toBe('changed');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('refresh y logout se serializan y se revoca el token rotado', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, data: { token: 'new', refreshToken: 'rotated' } }) } as Response)
    .mockResolvedValueOnce({ ok: true } as Response);
  const refresh = refreshStoredSessionForSocket({ apiBase: api, storageKey: key });
  const logout = logoutStoredSession(api, key, 'access');
  await Promise.all([refresh, logout]);
  expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({ refreshToken: 'rotated' });
  expect(readStoredSession(key).token).toBeNull();
});

test('publica el access token después del refresh y no vuelve a escribir fuera del bloqueo', async () => {
  const writes: Array<[string, string, boolean]> = [];
  let lockDepth = 0;
  const locks = (globalThis as any).navigator.locks;
  const request = locks.request;
  locks.request = (name: string, fn: () => Promise<unknown>) =>
    request(name, async () => {
      lockDepth += 1;
      try {
        return await fn();
      } finally {
        lockDepth -= 1;
      }
    });
  const storage = window.localStorage;
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (name: string, value: string) => {
    writes.push([name, value, lockDepth > 0]);
    setItem(name, value);
  };
  jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200,
    json: async () => ({ success: true, data: { token: 'new', refreshToken: 'rotated' } }) } as Response);
  expect(await refreshStoredSessionForSocket({ apiBase: api, storageKey: key })).toEqual({ ok: true, token: 'new' });
  expect(writes).toEqual([
    [`${key}.refreshOperation`, expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), true],
    [`${key}.refreshToken`, 'rotated', true],
    [`${key}.token`, 'new', true],
  ]);
});

test('sin Web Locks falla de forma segura sin revocar ni borrar credenciales', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  await expect(logoutStoredSession(api, key, 'access')).rejects.toThrow();
  expect(await refreshStoredSessionForSocket({ apiBase: api, storageKey: key })).toEqual({ ok: false, definitive: false });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(readStoredSession(key).refreshToken).toBe('refresh');
});

test('respuesta tardía de logout no borra otra sesión', async () => {
  let release!: (value: Response) => void;
  jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const pending = logoutStoredSession(api, key, 'access');
  await Promise.resolve();
  login('other', 'other-refresh');
  release({ ok: true } as Response);
  await expect(pending).resolves.toBe('changed');
  expect(readStoredSession(key).token).toBe('other');
});

test('revocación tardía de socket no afecta otra sesión', () => {
  const socket = { auth: {}, disconnect: jest.fn(), connect: jest.fn() };
  const onLoggedOut = jest.fn();
  const handler = createSocketSessionHandler({ apiBase: api, storageKey: key, socket, onLoggedOut });
  login('other', 'other-refresh');
  handler({ reason: 'revoked' });
  expect(onLoggedOut).not.toHaveBeenCalled();
  expect(readStoredSession(key).token).toBe('other');
});

test('revocación de socket limpia la sesión vigente', () => {
  const socket = { auth: {}, disconnect: jest.fn(), connect: jest.fn() };
  const onLoggedOut = jest.fn();
  createSocketSessionHandler({ apiBase: api, storageKey: key, socket, onLoggedOut })({ reason: 'revoked' });
  expect(socket.disconnect).toHaveBeenCalledTimes(1);
  expect(onLoggedOut).toHaveBeenCalledTimes(1);
  expect(readStoredSession(key).token).toBeNull();
});

test('socket expired renueva y reconecta con token nuevo', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200,
    json: async () => ({ success: true, data: { token: 'new', refreshToken: 'rotated' } }) } as Response);
  const socket = { auth: {}, disconnect: jest.fn(), connect: jest.fn() };
  const onLoggedOut = jest.fn();
  createSocketSessionHandler({ apiBase: api, storageKey: key, socket, onLoggedOut })({ reason: 'expired' });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(socket.auth).toEqual({ token: 'new' });
  expect(socket.connect).toHaveBeenCalledTimes(1);
  expect(onLoggedOut).not.toHaveBeenCalled();
});

test('revoked prevalece sobre una renovación de socket pendiente', async () => {
  let release!: (value: Response) => void;
  jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const socket = { auth: {}, disconnect: jest.fn(), connect: jest.fn() };
  const onLoggedOut = jest.fn();
  const handler = createSocketSessionHandler({ apiBase: api, storageKey: key, socket, onLoggedOut });
  handler({ reason: 'expired' });
  await Promise.resolve();
  handler({ reason: 'revoked' });
  release({ ok: true, status: 200, json: async () => ({ success: true, data: { token: 'new', refreshToken: 'rotated' } }) } as Response);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(readStoredSession(key).token).toBeNull();
  expect(onLoggedOut).toHaveBeenCalledTimes(1);
  expect(socket.connect).not.toHaveBeenCalled();
});
