import { installSocketRecovery } from '../../../shared/src/socket-recovery';

const key = 'test.socket';
let values: Record<string, string>;
let handlers: Record<string, Array<(...args: any[]) => void>>;

function setup() {
  handlers = {};
  const socket = {
    auth: {} as unknown, connected: false,
    connect: jest.fn(), disconnect: jest.fn(),
    on: (event: string, fn: (...args: any[]) => void) => { (handlers[event] ||= []).push(fn); },
    off: (event: string, fn: (...args: any[]) => void) => { handlers[event] = (handlers[event] || []).filter(x => x !== fn); },
  };
  const emit = (event: string, value?: unknown) => handlers[event]?.forEach(fn => fn(value));
  const onLoggedOut = jest.fn();
  const stop = installSocketRecovery({ apiBase: '/api', storageKey: key, socket, isActive: () => true, onLoggedOut });
  return { socket, emit, onLoggedOut, stop };
}

beforeEach(() => {
  jest.useFakeTimers();
  values = { [`${key}.token`]: 'old', [`${key}.refreshToken`]: 'refresh', [`${key}.sessionId`]: 'one' };
  (globalThis as any).window = { localStorage: {
    getItem: (k: string) => values[k] ?? null,
    setItem: (k: string, v: string) => { values[k] = v; },
    removeItem: (k: string) => { delete values[k]; },
  } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
});
afterEach(() => { jest.useRealTimers(); });

test.each(['AUTH_VALIDATION_ERROR', 'server disconnect'])('%s mantiene reintentos espaciados sin borrar sesión', reason => {
  const { socket, emit, stop, onLoggedOut } = setup();
  if (reason === 'server disconnect') emit('disconnect', 'io server disconnect');
  else emit('connect_error', new Error(reason));
  for (const delay of [20000, 30000, 60000, 60000, 60000]) {
    jest.advanceTimersByTime(delay);
    if (reason === 'server disconnect') emit('disconnect', 'io server disconnect');
    else emit('connect_error', new Error(reason));
  }
  jest.advanceTimersByTime(59999);
  expect(socket.connect).toHaveBeenCalledTimes(5);
  jest.advanceTimersByTime(1);
  expect(socket.connect).toHaveBeenCalledTimes(6);
  expect(onLoggedOut).not.toHaveBeenCalled();
  expect(values[`${key}.token`]).toBe('old');
  stop();
});

test('un refresh transitorio se reintenta de forma acotada y cleanup cancela', async () => {
  const { socket, emit, stop, onLoggedOut } = setup();
  emit('connect_error', new Error('UNAUTHORIZED'));
  await Promise.resolve();
  expect(socket.disconnect).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(20000);
  await Promise.resolve();
  await Promise.resolve();
  stop();
  jest.advanceTimersByTime(200000);
  expect(socket.connect).not.toHaveBeenCalled();
  expect(onLoggedOut).not.toHaveBeenCalled();
  expect(values[`${key}.token`]).toBe('old');
});

test('revocación actual cierra UI y una revocación tardía no afecta otra sesión', () => {
  const first = setup();
  values[`${key}.sessionId`] = 'two';
  values[`${key}.token`] = 'new';
  first.emit('auth:session', { reason: 'revoked' });
  expect(first.onLoggedOut).not.toHaveBeenCalled();
  expect(values[`${key}.token`]).toBe('new');
  first.stop();
  const second = setup();
  second.emit('auth:session', { reason: 'revoked' });
  expect(second.onLoggedOut).toHaveBeenCalledTimes(1);
  expect(values[`${key}.token`]).toBeUndefined();
  second.stop();
});

test('desconexiones inmediatas repetidas mantienen el backoff máximo', () => {
  const { socket, emit, stop } = setup();
  emit('disconnect', 'io server disconnect');
  for (const delay of [20000, 30000, 60000, 60000]) {
    jest.advanceTimersByTime(delay);
    emit('connect');
    emit('disconnect', 'io server disconnect');
  }
  jest.advanceTimersByTime(59999);
  expect(socket.connect).toHaveBeenCalledTimes(4);
  jest.advanceTimersByTime(1);
  expect(socket.connect).toHaveBeenCalledTimes(5);
  stop();
});

test('un reintento programado no utiliza una sesión reemplazada', () => {
  const { socket, emit, stop } = setup();
  emit('connect_error', new Error('AUTH_VALIDATION_ERROR'));
  values[`${key}.sessionId`] = 'other';
  values[`${key}.token`] = 'other-token';
  jest.advanceTimersByTime(200000);
  expect(socket.connect).not.toHaveBeenCalled();
  expect(values[`${key}.token`]).toBe('other-token');
  stop();
});

test('tras una caída prolongada una conexión estable cancela reintentos y reinicia el backoff', () => {
  const { socket, emit, stop } = setup();
  emit('connect_error', new Error('AUTH_VALIDATION_ERROR'));
  for (const delay of [20000, 30000, 60000, 60000]) {
    jest.advanceTimersByTime(delay);
    emit('connect_error', new Error('AUTH_VALIDATION_ERROR'));
  }
  jest.advanceTimersByTime(60000);
  expect(socket.connect).toHaveBeenCalledTimes(5);
  socket.connected = true;
  emit('connect');
  jest.advanceTimersByTime(60000);
  expect(socket.connect).toHaveBeenCalledTimes(5);
  socket.connected = false;
  emit('disconnect', 'io server disconnect');
  jest.advanceTimersByTime(19999);
  expect(socket.connect).toHaveBeenCalledTimes(5);
  jest.advanceTimersByTime(1);
  expect(socket.connect).toHaveBeenCalledTimes(6);
  stop();
  jest.advanceTimersByTime(120000);
  expect(socket.connect).toHaveBeenCalledTimes(6);
});

test('refresh transitorio continúa después de 110 segundos sin cerrar sesión', async () => {
  const { socket, emit, stop, onLoggedOut } = setup();
  emit('connect_error', new Error('UNAUTHORIZED'));
  await jest.advanceTimersByTimeAsync(230000);
  expect(socket.disconnect.mock.calls.length).toBeGreaterThanOrEqual(5);
  expect(onLoggedOut).not.toHaveBeenCalled();
  expect(values[`${key}.token`]).toBe('old');
  stop();
  const calls = socket.disconnect.mock.calls.length;
  await jest.advanceTimersByTimeAsync(120000);
  expect(socket.disconnect).toHaveBeenCalledTimes(calls);
});
