import { buildApp } from '../app';
import { prisma } from '../config/database';
import * as refresh from '../services/refresh-token.service';
import { passwordResetVersion as version } from './auth.routes';

describe('password lifecycle: hermetic characterization', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => { app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false }); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('only one concurrent reset can claim the same credential version', async () => {
    let password = 'old-password';
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => fn(prisma));
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([] as never);
    jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1 as never);
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async () => ({ password }) as never);
    jest.spyOn(prisma.user, 'updateMany').mockImplementation(async ({ where, data }: any) => {
      if (where.password !== password) return { count: 0 };
      password = data.password;
      return { count: 1 };
    });
    const revoke = jest.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValue({ count: 1 });
    const grant = app.jwt.sign({ sub: 'test-user', intent: 'password_reset', verification: 'firebase_sms',
      credentialVersion: version('test-user', password) });
    const send = () => app.inject({ method: 'POST', url: '/auth/reset-password',
      headers: { authorization: `Bearer ${grant}` }, payload: { newPassword: 'test-password' } });
    expect((await Promise.all([send(), send()])).map(r => r.statusCode).sort()).toEqual([200, 401]);
    expect((await send()).statusCode).toBe(401);
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('returns 503 without leaking a transaction failure', async () => {
    let password = 'old-password';
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => {
      const before = password;
      try { return await fn(prisma); } catch (error) { password = before; throw error; }
    });
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([] as never);
    jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1 as never);
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async () => ({ password }) as never);
    jest.spyOn(prisma.user, 'updateMany').mockImplementation(async ({ data }: any) => {
      password = data.password;
      return { count: 1 };
    });
    jest.spyOn(prisma.refreshToken, 'updateMany').mockRejectedValue(new Error('internal detail'));
    const grant = app.jwt.sign({ sub: 'test-user', intent: 'password_reset', verification: 'firebase_sms',
      credentialVersion: version('test-user', 'old-password') });
    const response = await app.inject({ method: 'POST', url: '/auth/reset-password',
      headers: { authorization: `Bearer ${grant}` }, payload: { newPassword: 'test-password' } });
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('internal detail');
    expect(password).toBe('old-password');
  });

  it('rejects a grant after another password change', async () => {
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => fn(prisma));
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([] as never);
    jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1 as never);
    jest.spyOn(prisma.user, 'findUnique').mockResolvedValue({ password: 'changed-password' } as never);
    const update = jest.spyOn(prisma.user, 'updateMany');
    const grant = app.jwt.sign({ sub: 'test-user', intent: 'password_reset', verification: 'firebase_sms',
      credentialVersion: version('test-user', 'old-password') });
    const response = await app.inject({ method: 'POST', url: '/auth/reset-password',
      headers: { authorization: `Bearer ${grant}` }, payload: { newPassword: 'test-password' } });
    expect(response.statusCode).toBe(401);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects reset grants with the wrong purpose or verification without writes', async () => {
    const update = jest.spyOn(prisma.user, 'update').mockResolvedValue({} as never);
    const revoke = jest.spyOn(refresh, 'revokeAllUserRefreshTokens').mockResolvedValue(undefined);
    for (const claims of [
      { sub: 'test-user', intent: 'register', verification: 'firebase_sms' },
      { sub: 'test-user', intent: 'password_reset', verification: 'other' },
      { sub: 'test-user', intent: 'password_reset', verification: 'firebase_sms' },
      { sub: 'test-user', intent: 'password_reset', verification: 'email', credentialVersion: 'a'.repeat(64) },
    ]) {
      const response = await app.inject({ method: 'POST', url: '/auth/reset-password',
        headers: { authorization: `Bearer ${app.jwt.sign(claims)}` }, payload: { newPassword: 'test-password' } });
      expect(response.statusCode).toBe(401);
    }
    expect(update).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it('changes a customer password and revokes refresh tokens transactionally', async () => {
    jest.spyOn(prisma.user, 'findUnique').mockImplementation(async (args: any) =>
      (args.select?.password ? { id: 'test-user', password: 'old-test-password' } : { id: 'test-user', status: 'ACTIVE', role: 'CUSTOMER' }) as never);
    jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => fn(prisma));
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([{ id: '00000000-0000-4000-8000-000000000000' }] as never);
    jest.spyOn(prisma, '$executeRaw').mockResolvedValue(1 as never);
    const update = jest.spyOn(prisma.user, 'updateMany').mockResolvedValue({ count: 1 });
    const revoke = jest.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValue({ count: 1 });
    const response = await app.inject({ method: 'PATCH', url: '/customer/profile/password',
      headers: { authorization: `Bearer ${app.jwt.sign({ sub: 'test-user', role: 'CUSTOMER', sid: '00000000-0000-4000-8000-000000000000' })}` },
      payload: { currentPassword: 'old-test-password', newPassword: 'new-test-password' } });
    expect(response.statusCode).toBe(200);
    expect(update).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});
