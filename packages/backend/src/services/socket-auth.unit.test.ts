jest.mock('../config/database', () => ({
  prisma: { user: { findUnique: jest.fn() } },
}));
jest.mock('../config/single-restaurant', () => ({
  businessPrincipalAllowed: jest.fn(),
}));
jest.mock('../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { prisma } from '../config/database';
import { businessPrincipalAllowed } from '../config/single-restaurant';
import { setupSocketIO, SocketSessionOptions, SocketTokenVerifier } from './socket.service';

const findUser = prisma.user.findUnique as jest.Mock;
const allowed = businessPrincipalAllowed as jest.Mock;

async function handshake(verifier?: SocketTokenVerifier) {
  let middleware: any;
  const io = {
    use: (fn: any) => { middleware = fn; },
    on: jest.fn(),
    engine: { on: jest.fn() },
  };
  setupSocketIO(io as any, verifier);
  const socket = { id: 'socket', handshake: { auth: { token: 'token' } }, data: {} as any };
  const next = jest.fn();
  await middleware(socket, next);
  return { socket, next };
}

describe('socket handshake authorization', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    findUser.mockResolvedValue({ role: 'CUSTOMER', status: 'ACTIVE' });
    allowed.mockResolvedValue(true);
  });

  const customer = () => ({ sub: 'u1', role: 'CUSTOMER' });

  it.each(['ACTIVE', 'SUSPENDED'])('accepts a %s customer', async (status) => {
    findUser.mockResolvedValue({ role: 'CUSTOMER', status });
    const { socket, next } = await handshake(customer);
    expect(next).toHaveBeenCalledWith();
    expect(socket.data).toEqual({ userId: 'u1', role: 'CUSTOMER' });
  });

  it('accepts the authorized restaurant', async () => {
    findUser.mockResolvedValue({ role: 'RESTAURANT', status: 'ACTIVE' });
    const { next } = await handshake(() => ({ sub: 'r1', role: 'RESTAURANT' }));
    expect(next).toHaveBeenCalledWith();
  });

  it.each([null, { role: 'CUSTOMER', status: 'INACTIVE' }, { role: 'RESTAURANT', status: 'ACTIVE' }])(
    'rejects nonexistent, inactive or mismatched users: %s', async (user) => {
      findUser.mockResolvedValue(user);
      const { next, socket } = await handshake(customer);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'UNAUTHORIZED' }));
      expect(socket.data).toEqual({});
    },
  );

  it.each([
    undefined,
    () => null,
    () => { throw new Error('invalid'); },
    () => ({ sub: 'u1', role: 'DRIVER' }),
    () => ({ sub: 'u1', role: 'ADMIN' }),
    () => ({ sub: 'u1', role: 'CUSTOMER', scope: 'wingslab-driver-account' }),
    () => ({ sub: '', role: 'CUSTOMER' }),
  ])('rejects missing, invalid or disallowed credentials', async (verifier) => {
    const { next } = await handshake(verifier);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'UNAUTHORIZED' }));
    expect(findUser).not.toHaveBeenCalled();
  });

  it('rejects a restaurant outside business scope', async () => {
    findUser.mockResolvedValue({ role: 'RESTAURANT', status: 'ACTIVE' });
    allowed.mockResolvedValue(false);
    const { next } = await handshake(() => ({ sub: 'r2', role: 'RESTAURANT' }));
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'UNAUTHORIZED' }));
  });

  it.each(['user', 'business'])('distinguishes a %s database failure', async (failure) => {
    if (failure === 'user') findUser.mockRejectedValue(new Error('db down'));
    else allowed.mockRejectedValue(new Error('db down'));
    const { next, socket } = await handshake(customer);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'AUTH_VALIDATION_ERROR' }));
    expect(socket.data).toEqual({});
  });
});

describe('optional socket session revalidation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    findUser.mockResolvedValue({ role: 'CUSTOMER', status: 'ACTIVE' });
    allowed.mockResolvedValue(true);
  });
  afterEach(() => { jest.useRealTimers(); });

  async function connect(checkSession: SocketSessionOptions['checkSession'], verifier: SocketTokenVerifier) {
    let middleware: any;
    let connection: any;
    const handlers: Record<string, (...args: any[]) => void> = {};
    const socket = {
      id: 'socket', handshake: { auth: { token: 'secret' } }, data: {},
      on: (event: string, fn: (...args: any[]) => void) => { handlers[event] = fn; },
      emit: jest.fn(),
      disconnect: jest.fn(() => handlers.disconnect?.('server disconnect')),
    };
    setupSocketIO({
      use: (fn: any) => { middleware = fn; },
      on: (_event: string, fn: any) => { connection = fn; },
      engine: { on: jest.fn() },
    } as any, verifier, { checkSession, intervalMs: 1000 });
    const next = jest.fn();
    await middleware(socket, next);
    if (!next.mock.calls[0][0]) connection(socket);
    return { socket, next, handlers };
  }

  const customer = () => ({ sub: 'u1', role: 'CUSTOMER', sid: 'session-1' });
  const tick = async () => { await jest.advanceTimersByTimeAsync(1000); };

  it('coalesces overlapping checks for multiple sockets in one account session', async () => {
    let middleware: any;
    let resolveCheck!: (result: 'valid' | 'invalid') => void;
    const check = jest.fn(() => new Promise<'valid' | 'invalid'>(resolve => { resolveCheck = resolve; }));
    setupSocketIO({
      use: (fn: any) => { middleware = fn; },
      on: jest.fn(),
      engine: { on: jest.fn() },
    } as any, customer, { checkSession: check, intervalMs: 1000 });
    const makeSocket = () => ({
      id: 'socket', handshake: { auth: { token: 'same-session-token' } }, data: {},
    });
    const socketA = makeSocket();
    const socketB = makeSocket();
    const nextA = jest.fn();
    const nextB = jest.fn();
    const authA = middleware(socketA, nextA);
    const authB = middleware(socketB, nextB);
    expect(check).toHaveBeenCalledTimes(1);
    resolveCheck('valid');
    await Promise.all([authA, authB]);
    expect(nextA).toHaveBeenCalledWith();
    expect(nextB).toHaveBeenCalledWith();
  });

  it('rejects revoked sessions at handshake and distinguishes store failures', async () => {
    const revoked = await connect(async () => 'invalid', customer);
    expect(revoked.next).toHaveBeenCalledWith(expect.objectContaining({ message: 'UNAUTHORIZED' }));
    const unavailable = await connect(async () => { throw new Error('down'); }, customer);
    expect(unavailable.next).toHaveBeenCalledWith(expect.objectContaining({ message: 'AUTH_VALIDATION_ERROR' }));
  });

  it('disconnects an already open socket after confirmed revocation', async () => {
    const check = jest.fn().mockResolvedValueOnce('valid').mockResolvedValue('invalid');
    const { socket } = await connect(check, customer);
    await tick();
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ sid: 'session-1' }));
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.emit).toHaveBeenCalledWith('auth:session', { reason: 'revoked' });
    await tick();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('disconnects after token expiration without consulting the session store', async () => {
    const verifier = jest.fn().mockReturnValueOnce(customer()).mockReturnValue(null);
    const check = jest.fn().mockResolvedValue('valid');
    const { socket } = await connect(check, verifier);
    await tick();
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('disconnects at the exact expiry even when a session check is still pending', async () => {
    const exp = Math.floor(Date.now() / 1000) + 2;
    const check = jest.fn().mockResolvedValueOnce('valid')
      .mockImplementation(() => new Promise(() => {}));
    const { socket } = await connect(check, () => ({ ...customer(), exp }));
    await jest.advanceTimersByTimeAsync(2000);
    expect(socket.emit).toHaveBeenCalledWith('auth:session', { reason: 'expired' });
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('keeps suspended users connected and retries transient failures', async () => {
    findUser.mockResolvedValue({ role: 'CUSTOMER', status: 'SUSPENDED' });
    const check = jest.fn().mockResolvedValueOnce('valid')
      .mockRejectedValueOnce(new Error('temporary')).mockResolvedValue('valid');
    const { socket, handlers } = await connect(check, customer);
    await tick();
    await tick();
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(3);
    handlers.disconnect('client disconnect');
    await tick();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('disconnects when the combined session, role, status or business check becomes invalid', async () => {
    const check = jest.fn().mockResolvedValueOnce('valid').mockResolvedValue('invalid');
    const { socket } = await connect(check, customer);
    await tick();
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });
});
