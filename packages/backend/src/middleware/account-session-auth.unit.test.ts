const findUser = jest.fn();
const verifySession = jest.fn();
jest.mock('../config/database', () => ({ prisma: { user: { findUnique: (...args: unknown[]) => findUser(...args) } } }));
jest.mock('../services/account-session.service', () => ({ verifyAccountSession: (...args: unknown[]) => verifySession(...args) }));
import { authenticate, tryAuthenticate } from './auth';

function context(user: unknown) {
  const request = { user, jwtVerify: jest.fn().mockResolvedValue(user), headers: {}, id: 'test' } as any;
  const reply: any = { statusCode: 200, status(code: number) { this.statusCode = code; return this; }, send(body: unknown) { this.body = body; return this; } };
  return { request, reply };
}
beforeEach(() => {
  jest.resetAllMocks();
  findUser.mockResolvedValue({ role: 'CUSTOMER', status: 'SUSPENDED' });
  verifySession.mockResolvedValue(true);
});
test('suspended customer requires a live session', async () => {
  const { request, reply } = context({ sub: 'u', role: 'CUSTOMER', sid: 's' });
  await authenticate(request, reply);
  expect(reply.statusCode).toBe(200);
  expect(verifySession).toHaveBeenCalledWith('s', 'u');
  verifySession.mockResolvedValue(false);
  await authenticate(request, reply);
  expect(reply.statusCode).toBe(401);
});
test('rejects legacy, stale role, and grants', async () => {
  verifySession.mockResolvedValue(false);
  const legacy = context({ sub: 'u', role: 'CUSTOMER' });
  await authenticate(legacy.request, legacy.reply);
  expect(legacy.reply.statusCode).toBe(401);
  const stale = context({ sub: 'u', role: 'DRIVER' });
  await authenticate(stale.request, stale.reply);
  expect(stale.reply.statusCode).toBe(401);
  const grant = context({ sub: 'u', role: 'CUSTOMER', intent: 'password_reset' });
  await authenticate(grant.request, grant.reply);
  expect(grant.reply.statusCode).toBe(401);
});
test('database failure fails closed, including optional authentication', async () => {
  findUser.mockRejectedValue(new Error('offline'));
  const { request, reply } = context({ sub: 'u', role: 'CUSTOMER', sid: 's' });
  await authenticate(request, reply);
  expect(reply.statusCode).toBe(503);
  await expect(tryAuthenticate(request)).rejects.toThrow('offline');
});
