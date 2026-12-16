import { buildApp } from '../app';
import * as sessions from '../services/driver-account-session.service';

describe('driver session HTTP contract', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const sid = '12345678-1234-1234-1234-123456789012';
  const secret = 'A'.repeat(43);
  const sign = (claims: object) => `Bearer ${app.jwt.sign(claims)}`;
  const claims = { sub: 'driver', role: 'DRIVER', scope: 'wingslab-driver-account', sid };
  beforeAll(async () => { app = await buildApp({ enableRateLimit: false, enableSocketIO: false, enableJobs: false }); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { await app.close(); });

  it('rotates without caching and rejects invalid or unavailable credentials distinctly', async () => {
    const rotate = jest.spyOn(sessions, 'rotateDriverAccountSession')
      .mockResolvedValueOnce({ id: sid, userId: 'driver', refreshToken: secret,
        refreshExpiresAt: new Date('2030-01-01'), absoluteExpiresAt: new Date('2030-03-01') })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('sensitive database detail'));
    const send = () => app.inject({ method: 'POST', url: '/auth/wingslab-driver/refresh', payload: { refreshToken: secret } });
    const ok = await send();
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json().data.expiresIn).toBe(900);
    expect(ok.json().data.refreshExpiresAt).toBe('2030-01-01T00:00:00.000Z');
    expect(app.jwt.verify<any>(ok.json().data.token)).toMatchObject(claims);
    expect((await send()).statusCode).toBe(401);
    const failure = await send();
    expect(failure.statusCode).toBe(503);
    expect(failure.body).not.toContain('sensitive database detail');
    expect((await app.inject({ method: 'POST', url: '/auth/wingslab-driver/refresh', payload: { refreshToken: secret, extra: true } })).statusCode).toBe(401);
    expect(rotate).toHaveBeenCalledTimes(3);
  });

  it('revokes only with the correct signed role, scope and session id', async () => {
    const revoke = jest.spyOn(sessions, 'revokeDriverAccountSession').mockResolvedValue();
    const logout = (authorization: string) => app.inject({ method: 'POST', url: '/auth/wingslab-driver/logout', headers: { authorization } });
    for (const wrong of [
      { ...claims, role: 'CUSTOMER' }, { ...claims, scope: 'other' }, { ...claims, sid: '' },
    ]) expect((await logout(sign(wrong))).statusCode).toBe(401);
    expect(revoke).not.toHaveBeenCalled();
    expect((await logout(sign(claims))).statusCode).toBe(200);
    expect(revoke).toHaveBeenCalledWith(sid, 'driver');
  });

  it('fails closed when session validation fails or is unavailable', async () => {
    const validate = jest.spyOn(sessions, 'validateDriverAccountSession').mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline'));
    const me = () => app.inject({ method: 'GET', url: '/auth/wingslab-driver/me', headers: { authorization: sign(claims) } });
    expect((await me()).statusCode).toBe(401);
    expect((await me()).statusCode).toBe(503);
    expect(validate).toHaveBeenCalledWith(sid, 'driver');
  });

  it('permits logout with the current refresh credential when access expired', async () => {
    const revoke = jest.spyOn(sessions, 'revokeDriverAccountSessionByRefresh')
      .mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline'));
    const logout = () => app.inject({ method: 'POST', url: '/auth/wingslab-driver/logout', payload: { refreshToken: secret } });
    expect((await logout()).statusCode).toBe(200);
    expect((await logout()).statusCode).toBe(401);
    expect((await logout()).statusCode).toBe(503);
    expect(revoke).toHaveBeenCalledWith(secret);
  });
});
