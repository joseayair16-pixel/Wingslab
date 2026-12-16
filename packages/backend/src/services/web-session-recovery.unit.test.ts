import { webcrypto } from 'node:crypto';
import { clearStoredSession, requestJson, setGlobalSessionExpiredHandler } from '../../../shared/src/web';

describe('recuperación de sesión web', () => {
  let storage: Map<string, string>;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    storage = new Map([
      ['test.token', 'old-access'],
      ['test.refreshToken', 'old-refresh'],
      ['test.sessionId', 'session-1'],
      ['test.user', JSON.stringify({ id: 'user-1' })],
    ]);
    (globalThis as any).window = { setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args), localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    } };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      locks: { request: async (_name: string, fn: () => unknown) => fn() },
    } });
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  });

  afterEach(() => {
    delete (globalThis as any).window;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete (globalThis as any).navigator;
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
    else delete (globalThis as any).crypto;
    globalThis.fetch = originalFetch;
    setGlobalSessionExpiredHandler(null);
    jest.restoreAllMocks();
  });

  function config() {
    return {
      storageKey: 'test',
      refreshToken: 'old-refresh',
      isCurrent: (access: string, refresh: string | null | undefined) =>
        storage.get('test.token') === access && (storage.get('test.refreshToken') ?? null) === (refresh || null),
      onRefreshed: jest.fn(),
      onRefreshFailed: jest.fn(),
    };
  }

  const response = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('repite la petición tras renovar incluso con reintentos desactivados', async () => {
    const refreshConfig = config();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { success: true, data: { token: 'new-access', refreshToken: 'new-refresh' } }))
      .mockResolvedValueOnce(response(200, { success: true }));
    globalThis.fetch = fetchMock as any;
    await expect(requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
      retry: { attempts: 0 }, refreshConfig })).resolves.toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const refreshBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(refreshBody.operation).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(storage.get('test.token')).toBe('new-access');
    expect(storage.has('test.refreshOperation')).toBe(false);
    expect(refreshConfig.onRefreshFailed).not.toHaveBeenCalled();
  });

  it('mantiene la operación tras un fallo transitorio y la reutiliza', async () => {
    jest.useFakeTimers();
    const refreshConfig = config();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(503, {}))
      .mockResolvedValueOnce(response(503, {}))
      .mockResolvedValueOnce(response(503, {}))
      .mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { success: true, data: { token: 'new-access', refreshToken: 'new-refresh' } }))
      .mockResolvedValueOnce(response(200, { success: true }));
    globalThis.fetch = fetchMock as any;
    try {
      const first = requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
        retry: { attempts: 0 }, refreshConfig }).catch(error => error);
      await jest.runAllTimersAsync();
      await first;
      expect(fetchMock).toHaveBeenCalledTimes(4);
      const operation = storage.get('test.refreshOperation');
      expect(operation).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(refreshConfig.onRefreshFailed).not.toHaveBeenCalled();
      await requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
        retry: { attempts: 0 }, refreshConfig });
      expect(JSON.parse(fetchMock.mock.calls[5][1].body).operation).toBe(operation);
      expect(storage.has('test.refreshOperation')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('notifica el cierre si el servidor rechaza el refresh', async () => {
    const refreshConfig = config();
    globalThis.fetch = jest.fn().mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(401, {})) as any;
    await expect(requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
      retry: { attempts: 0 }, refreshConfig })).rejects.toBeDefined();
    expect(refreshConfig.onRefreshFailed).toHaveBeenCalledTimes(1);
  });

  it('recupera una renovación cuya respuesta llegó incompleta sin cerrar sesión', async () => {
    jest.useFakeTimers();
    const refreshConfig = config();
    const fetchMock = jest.fn().mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { success: true, data: { token: 'new-access' } }))
      .mockResolvedValueOnce(response(200, { success: true, data: { token: 'new-access', refreshToken: 'new-refresh' } }))
      .mockResolvedValueOnce(response(200, { success: true }));
    globalThis.fetch = fetchMock as any;
    try {
      const result = requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
        retry: { attempts: 0 }, refreshConfig });
      await jest.runAllTimersAsync();
      await expect(result).resolves.toEqual({ success: true });
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).operation)
        .toBe(JSON.parse(fetchMock.mock.calls[2][1].body).operation);
      expect(refreshConfig.onRefreshFailed).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('limita el tiempo de lectura de un cuerpo de refresh que no termina', async () => {
    jest.useFakeTimers();
    const refreshConfig = config();
    globalThis.fetch = jest.fn().mockImplementation(async (_url, options) => {
      if (!_url.endsWith('/auth/refresh')) return response(401, {});
      return { ok: true, status: 200, json: () => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }) };
    }) as any;
    try {
      const result = requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
        timeoutMs: 100, retry: { attempts: 0 }, refreshConfig }).catch(error => error);
      await jest.runAllTimersAsync();
      const error = await result;
      expect(error.isTransient).toBe(true);
      expect(refreshConfig.onRefreshFailed).not.toHaveBeenCalled();
      expect(storage.get('test.refreshOperation')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    } finally {
      jest.useRealTimers();
    }
  });

  it('no emite un cierre global tardío tras gestionar un rechazo con configuración propia', async () => {
    const refreshConfig = config();
    const globalHandler = jest.fn();
    setGlobalSessionExpiredHandler(globalHandler);
    globalThis.fetch = jest.fn().mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(401, {})) as any;
    await expect(requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
      retry: { attempts: 0 }, refreshConfig })).rejects.toBeDefined();
    expect(refreshConfig.onRefreshFailed).toHaveBeenCalledTimes(1);
    expect(globalHandler).not.toHaveBeenCalled();
  });

  it('no cierra una sesión nueva si llega tarde el cuerpo de un 401 anterior', async () => {
    const refreshConfig = config();
    const globalHandler = jest.fn();
    setGlobalSessionExpiredHandler(globalHandler);
    let finishBody!: (value: string) => void;
    const delayedBody = new Promise<string>(resolve => { finishBody = resolve; });
    const firstResponse = { ok: false, status: 401, text: () => delayedBody };
    globalThis.fetch = jest.fn().mockResolvedValueOnce(firstResponse)
      .mockResolvedValueOnce(response(401, {})) as any;
    refreshConfig.onRefreshFailed.mockImplementation(() => {
      storage.set('test.token', 'replacement-access');
      storage.set('test.refreshToken', 'replacement-refresh');
      finishBody('{}');
    });
    await expect(requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
      retry: { attempts: 0 }, refreshConfig })).rejects.toBeDefined();
    expect(storage.get('test.token')).toBe('replacement-access');
    expect(globalHandler).not.toHaveBeenCalled();
  });

  it('notifica el cierre cuando falta la credencial de renovación', async () => {
    storage.delete('test.refreshToken');
    const refreshConfig = { ...config(), refreshToken: '' };
    globalThis.fetch = jest.fn().mockResolvedValueOnce(response(401, {})) as any;
    await expect(requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
      retry: { attempts: 0 }, refreshConfig })).rejects.toBeDefined();
    expect(refreshConfig.onRefreshFailed).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('notifica el cierre si también rechazan el token recién renovado', async () => {
    const refreshConfig = config();
    globalThis.fetch = jest.fn().mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { success: true, data: { token: 'new-access', refreshToken: 'new-refresh' } }))
      .mockResolvedValueOnce(response(401, {})) as any;
    await expect(requestJson({ apiBase: '/api', path: '/orders', token: 'old-access',
      retry: { attempts: 0 }, refreshConfig })).rejects.toBeDefined();
    expect(refreshConfig.onRefreshFailed).toHaveBeenCalledTimes(1);
  });

  it('elimina la operación pendiente al cerrar sesión', () => {
    storage.set('test.refreshOperation', 'pending');
    clearStoredSession('test');
    expect(storage.has('test.refreshOperation')).toBe(false);
  });
});
