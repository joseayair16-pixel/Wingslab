import { buildApp } from '../app';
import { prisma } from '../config/database';

describe('GET /auth/perfil access tokens', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let findUser: jest.SpyInstance;
  const SID = '00000000-0000-4000-8000-000000000000';
  const profile = (id: string, status = 'ACTIVE', role = 'CUSTOMER') => ({
    id, name: 'Test', lastName: 'User', phone: '5555555555',
    email: null, role, region: null, status,
    profilePhoto: null, createdAt: new Date(), dateOfBirth: null,
  });
  const request = (claims?: object) => app.inject({
    method: 'GET',
    url: '/auth/perfil',
    ...(claims ? { headers: { authorization: `Bearer ${app.jwt.sign(claims)}` } } : {}),
  });

  beforeAll(async () => {
    app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false });
  });
  beforeEach(() => {
    // Solo cuentan las sesiones vivas de la tabla AccountSession.
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([{ id: SID, userId: 'any' }] as never);
    findUser = jest.spyOn(prisma.user, 'findUnique').mockImplementation(async (args: any) =>
      profile(args.where.id) as any);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('rejects missing, malformed and expired credentials', async () => {
    expect((await request()).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/auth/perfil', headers: { authorization: 'Bearer invalid' } })).statusCode).toBe(401);
    const expired = app.jwt.sign({ sub: 'expired', role: 'CUSTOMER' }, { expiresIn: -10 });
    expect((await app.inject({ method: 'GET', url: '/auth/perfil', headers: { authorization: `Bearer ${expired}` } })).statusCode).toBe(401);
    expect(findUser).not.toHaveBeenCalled();
  });

  it('rejects recovery grants, invalid roles and unverified driver-account scope', async () => {
    for (const claims of [
      { sub: 'recovery', purpose: 'password_reset' },
      { sub: 'bad-role', role: 'NOT_A_ROLE' },
      { sub: 'driver-scope', role: 'DRIVER', scope: 'wingslab-driver-account', sid: 'session' },
      { role: 'CUSTOMER' },
    ]) {
      const response = await request(claims);
      expect([401, 403]).toContain(response.statusCode);
      expect(response.body).not.toContain('5555555555');
    }
  });

  it('returns only the authenticated identity for all legacy roles, including suspended accounts', async () => {
    for (const role of ['ADMIN', 'RESTAURANT', 'CUSTOMER', 'DRIVER']) {
      const id = `active-${role}`;
      findUser.mockResolvedValueOnce(profile(id, 'ACTIVE', role) as any);
      const response = await request({ sub: id, role, sid: SID });
      expect(response.statusCode).toBe(200);
      expect(response.json().data.id).toBe(id);
    }
    findUser.mockResolvedValue(profile('suspended-profile', 'SUSPENDED'));
    const response = await request({ sub: 'suspended-profile', role: 'CUSTOMER', sid: SID });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.status).toBe('SUSPENDED');
  });

  it('denies inactive or deleted users and fails closed on status lookup errors', async () => {
    findUser.mockResolvedValueOnce(profile('inactive-profile', 'INACTIVE'));
    expect((await request({ sub: 'inactive-profile', role: 'CUSTOMER', sid: SID })).statusCode).toBe(403);
    findUser.mockResolvedValueOnce(null);
    expect((await request({ sub: 'deleted-profile', role: 'CUSTOMER', sid: SID })).statusCode).toBe(401);
    findUser.mockRejectedValueOnce(new Error('database unavailable'));
    expect((await request({ sub: 'offline-profile', role: 'CUSTOMER', sid: SID })).statusCode).toBe(503);
  });

  it('denies an account disabled after its status was cached', async () => {
    const claims = { sub: 'cached-profile', role: 'CUSTOMER', sid: SID };
    expect((await request(claims)).statusCode).toBe(200);
    findUser.mockResolvedValueOnce(profile('cached-profile', 'INACTIVE'));
    const response = await request(claims);
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('ACCOUNT_DISABLED');
  });
});
