import Fastify from 'fastify';
import { createAccountSessionFutureRoutes } from './account-session-future.routes';

describe('preparatory account session HTTP router', () => {
  const old = 'A'.repeat(64);
  const next = 'B'.repeat(64);
  const rotate = jest.fn();
  const revoke = jest.fn();
  const signAccessToken = jest.fn();
  const app = Fastify({ logger: false });
  const send = (route: string, payload: unknown) =>
    app.inject({ method: 'POST', url: `/auth/${route}`, payload });

  beforeAll(async () => {
    await app.register(createAccountSessionFutureRoutes({ rotate, revoke, signAccessToken }), { prefix: '/auth' });
    await app.ready();
  });
  beforeEach(() => jest.resetAllMocks());
  afterAll(async () => { await app.close(); });

  it('rotates and passes only identity and session to the signer', async () => {
    rotate.mockResolvedValue({ id: 'session', userId: 'user', refreshToken: next });
    signAccessToken.mockResolvedValue('access');
    const response = await send('refresh', { refreshToken: old });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ success: true, data: { token: 'access', refreshToken: next } });
    expect(rotate).toHaveBeenCalledWith(old);
    expect(signAccessToken).toHaveBeenCalledWith({ id: 'session', userId: 'user' });
  });

  it('rejects malformed input without calling dependencies', async () => {
    for (const route of ['refresh', 'logout']) {
      for (const payload of [{}, { refreshToken: '' }, { refreshToken: old, extra: true }, { refreshToken: 123 }, [], { refreshToken: 'A'.repeat(65) }]) {
        const response = await send(route, payload);
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe('INVALID_PAYLOAD');
        expect(response.body).not.toContain(old);
      }
    }
    expect(rotate).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it('rejects invalid or consumed refresh without signing', async () => {
    rotate.mockResolvedValue(null);
    const response = await send('refresh', { refreshToken: old });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('INVALID_REFRESH_TOKEN');
    expect(signAccessToken).not.toHaveBeenCalled();
  });

  it('passes historical credentials to revocation and remains idempotent', async () => {
    revoke.mockResolvedValue(undefined);
    for (let i = 0; i < 2; i++) {
      const response = await send('logout', { refreshToken: old });
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ success: true });
    }
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledWith(old);
  });

  it('hides dependency errors and distinguishes outages from invalid credentials', async () => {
    rotate.mockRejectedValueOnce(new Error(old));
    revoke.mockRejectedValueOnce(new Error(old));
    rotate.mockResolvedValueOnce({ id: 'session', userId: 'user', refreshToken: next });
    signAccessToken.mockRejectedValueOnce(new Error(next));
    for (const route of ['refresh', 'logout', 'refresh']) {
      const response = await send(route, { refreshToken: old });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('SESSION_UNAVAILABLE');
      expect(response.body).not.toContain(old);
      expect(response.body).not.toContain(next);
    }
  });
});
