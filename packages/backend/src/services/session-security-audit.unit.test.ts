import { clearStoredSession } from '../../../shared/src/web';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { registerAuthRoutes, passwordResetVersion as version } from '../routes/auth.routes';
import { createRefreshToken, validateAndRotateRefreshToken } from './refresh-token.service';

type Row = { id: string; token: string; userId: string; expiresAt: Date; revokedAt: Date | null };

function reply() {
  const result: any = { statusCode: 200 };
  result.status = jest.fn((code: number) => { result.statusCode = code; return result; });
  result.send = jest.fn((body: unknown) => { result.body = body; return result; });
  return result;
}

describe('auditoría sintética de sesiones', () => {
  let rows: Row[];
  let handlers: Record<string, any>;
  let password: string;

  beforeEach(async () => {
    rows = [];
    password = 'synthetic-old';
    handlers = {};
    jest.spyOn(prisma.refreshToken, 'create').mockImplementation(async ({ data }: any) => {
      const row = { ...data, id: `row-${rows.length}`, revokedAt: null };
      rows.push(row);
      return row as any;
    });
    jest.spyOn(prisma.refreshToken, 'findUnique').mockImplementation(async ({ where }: any) =>
      (rows.find(row => row.token === where.token) ?? null) as any);
    jest.spyOn(prisma.refreshToken, 'updateMany').mockImplementation(async ({ where, data }: any) => {
      const matching = rows.filter(row =>
        (!where.id || row.id === where.id) &&
        (!where.userId || row.userId === where.userId) &&
        (!where.token || row.token === where.token) &&
        (!('revokedAt' in where) || row.revokedAt === where.revokedAt) &&
        (!where.expiresAt || row.expiresAt > where.expiresAt.gt));
      matching.forEach(row => { row.revokedAt = data.revokedAt; });
      return { count: matching.length };
    });
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => fn(prisma));
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([] as never);
    jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1 as never);
    jest.spyOn(prisma.user, 'update').mockResolvedValue({} as any);
    jest.spyOn(prisma.user, 'updateMany').mockImplementation(async ({ where, data }: any) => {
      if (where.password !== password) return { count: 0 };
      password = data.password;
      return { count: 1 };
    });
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async (args: any) =>
      (args.select?.password ? { password } : { status: 'ACTIVE' }) as any);
    await registerAuthRoutes({
      addHook: jest.fn(),
      get: jest.fn(),
      post: (path: string, ...args: any[]) => { handlers[path] = args[args.length - 1]; },
    } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete (globalThis as any).window;
  });

  it.each(['CUSTOMER', 'RESTAURANT'])(
    'limpiar almacenamiento local (%s) no revoca una copia de refresh',
    async role => {
      const storage = new Map<string, string>();
      (globalThis as any).window = { localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      } };
      const userId = `logout-${role}`;
      const refresh = await createRefreshToken(userId);
      storage.set('audit.token', 'synthetic-access');
      storage.set('audit.refreshToken', refresh);
      storage.set('audit.user', '{}');
      clearStoredSession('audit');
      expect(storage.has('audit.refreshToken')).toBe(false);
      expect(await validateAndRotateRefreshToken(refresh)).toEqual({
        userId, refreshToken: expect.any(String),
      });
    },
  );

  it('reset revoca refresh y sesiones: el acceso previo queda rechazado', async () => {
      const role = 'CUSTOMER';
      const sub = `reset-${role}`;
      const refresh = await createRefreshToken(sub);
      const response = reply();
      await handlers['/auth/reset-password']({
        body: { newPassword: 'synthetic-password' },
        jwtVerify: jest.fn().mockResolvedValue(undefined),
        user: { sub, intent: 'password_reset', verification: 'firebase_sms', credentialVersion: version(sub, password) },
      }, response);
      expect(response.statusCode).toBe(200);
      expect(await validateAndRotateRefreshToken(refresh)).toBeNull();
      const accessReply = reply();
      await authenticate({
        jwtVerify: jest.fn().mockResolvedValue(undefined),
        headers: {},
        user: { sub, role, phone: 'synthetic', sid: '00000000-0000-4000-8000-000000000000' },
      } as any, accessReply);
      expect(accessReply.statusCode).toBe(401);
    });

  it('el mismo token de recuperación no puede usarse dos veces', async () => {
    const request = {
      body: { newPassword: 'synthetic-password' },
      jwtVerify: jest.fn().mockResolvedValue(undefined),
      user: { sub: 'reset-replay', intent: 'password_reset', verification: 'firebase_sms',
        credentialVersion: version('reset-replay', password) },
    };
    const first = reply();
    const second = reply();
    await handlers['/auth/reset-password'](request, first);
    await handlers['/auth/reset-password'](request, second);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(401);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
  });
});
