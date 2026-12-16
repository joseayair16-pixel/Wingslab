import bcryptjs from 'bcryptjs';
import { buildApp } from '../app';
import { prisma } from '../config/database';

describe('authenticated password changes', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => { app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false }); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  describe.each([
    ['/customer/profile/password', 'CUSTOMER'],
    ['/restaurant-panel/password', 'RESTAURANT'],
  ])('%s', (url, role) => {
    const userId = `password-test-${role}`;
    let password: string;
    let revoked: boolean;
    let update: jest.SpyInstance;
    let revoke: jest.SpyInstance;
    let revokeSessions: jest.SpyInstance;
    const send = (currentPassword = 'old-password', tokenRole = role, newPassword = 'new-password') => app.inject({
      method: 'PATCH', url,
      headers: { authorization: `Bearer ${app.jwt.sign({ sub: userId, role: tokenRole, sid: '12345678-1234-1234-1234-123456789abc' })}` },
      payload: { currentPassword, newPassword },
    });
    const revokedStatements = () => revokeSessions.mock.calls
      .map(([call]) => (call as TemplateStringsArray).join('?'))
      .filter(text => text.includes('"revokedAt" = clock_timestamp()'));
    const expectAllThreeTablesRevoked = () => {
      const statements = revokedStatements();
      expect(statements).toHaveLength(2);
      const text = statements.join('\n');
      for (const table of ['"AccountSession"', '"WingslabDriverSession"']) expect(text).toContain(`UPDATE ${table}`);
      expect(revoke).toHaveBeenCalledTimes(1);
    };

    beforeEach(() => {
      password = 'old-password';
      revoked = false;
      jest.spyOn(prisma.user, 'findUnique').mockImplementation(async (args: any) =>
        (args.select?.password ? { id: userId, password } : { status: 'SUSPENDED', role }) as never);
      jest.spyOn(prisma, '$queryRaw').mockResolvedValue([{ id: '12345678-1234-1234-1234-123456789abc', userId }] as never);
      revokeSessions = jest.spyOn(prisma, '$executeRaw').mockImplementation(async (call: any) => {
        const text = (call as TemplateStringsArray).join('?');
        if (text.includes('"revokedAt" = clock_timestamp()')) revoked = true;
        return 1 as never;
      });
      revoke = jest.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValue({ count: 1 });
      jest.spyOn(prisma.restaurant, 'findUnique').mockResolvedValue({ userId, status: 'SUSPENDED' } as never);
      jest.spyOn(prisma, '$transaction').mockImplementation(async (fn: any) => {
        const before = password;
        const beforeRevoked = revoked;
        try { return await fn(prisma); } catch (error) { password = before; revoked = beforeRevoked; throw error; }
      });
      update = jest.spyOn(prisma.user, 'updateMany').mockImplementation(async (args: any) => {
        if (args.where.password !== password) return { count: 0 };
        password = args.data.password;
        return { count: 1 };
      });
    });

    it('accepts a suspended account, hashes the password and revokes every session', async () => {
      expect((await send()).statusCode).toBe(200);
      expect(await bcryptjs.compare('new-password', password)).toBe(true);
      expect(revoked).toBe(true);
      expectAllThreeTablesRevoked();
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('supports bcrypt and rejects a wrong current password without writes', async () => {
      password = await bcryptjs.hash('old-password', 4);
      expect((await send('wrong-password')).statusCode).toBe(409);
      expect(update).not.toHaveBeenCalled();
      expect(revokeSessions).not.toHaveBeenCalled();
      expect((await send()).statusCode).toBe(200);
    });

    it('rejects new passwords shorter than eight characters without changing the account', async () => {
      const response = await send('old-password', role, 'short7');
      expect(response.statusCode).toBe(400);
      expect(update).not.toHaveBeenCalled();
      expect(revoke).not.toHaveBeenCalled();
      expect(revokeSessions).not.toHaveBeenCalled();
    });

    it('allows only one concurrent change from the same password', async () => {
      expect((await Promise.all([send(), send()])).map(r => r.statusCode).sort()).toEqual([200, 409]);
      expect(revoke).toHaveBeenCalledTimes(1);
    });

    it('rolls back and hides transaction failures', async () => {
      revoke.mockRejectedValue(new Error('private database detail'));
      const response = await send();
      expect(response.statusCode).toBe(503);
      expect(response.body).not.toContain('private database detail');
      expect(password).toBe('old-password');
    });

    it('preserves role authorization', async () => {
      expect((await send('old-password', 'DRIVER')).statusCode).toBe(403);
      expect(update).not.toHaveBeenCalled();
    });
  });
});
