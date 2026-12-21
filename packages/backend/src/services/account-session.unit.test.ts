const query = jest.fn();
const execute = jest.fn();
const transaction = jest.fn();
jest.mock('../config/database', () => ({ prisma: {
  $queryRaw: (...args: unknown[]) => query(...args),
  $executeRaw: (...args: unknown[]) => execute(...args),
  $transaction: (...args: unknown[]) => transaction(...args),
} }));
import { createAccountSession, insertAccountSession, rotateAccountSession, rotateAccountSessionPrepared, revokeAccountSession, verifyAccountSession, verifySocketAccountSession } from './account-session.service';
import { hashToken } from '../utils/crypto';
const sql = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?');
const family = { id: '12345678-1234-1234-1234-123456789abc', userId: 'user' };
const token = 'a'.repeat(64);
beforeEach(() => {
  jest.resetAllMocks();
  transaction.mockImplementation(async fn => fn({ $queryRaw: query, $executeRaw: execute }));
  query.mockResolvedValue([]);
  execute.mockResolvedValue(1);
});
test('creation locks user, rechecks credentials and stores hash', async () => {
  const result = await createAccountSession('user', 'verified-hash');
  expect(sql(query.mock.calls[0])).toContain('FOR UPDATE');
  expect(sql(execute.mock.calls[0])).toContain('u."password" = ?');
  expect(execute.mock.calls[1]).toContain(hashToken(result!.refreshToken));
  expect(execute.mock.calls[1]).not.toContain(result!.refreshToken);
});
test('stale credentials do not create refresh', async () => {
  execute.mockResolvedValueOnce(0);
  expect(await createAccountSession('user', 'stale')).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});
test('registration inserts both session and hashed credential using caller transaction', async () => {
  const session = await insertAccountSession({ $queryRaw: query, $executeRaw: execute } as never, 'user');
  expect(sql(execute.mock.calls[0])).toContain('INSERT INTO "AccountSession"');
  expect(sql(execute.mock.calls[1])).toContain('INSERT INTO "RefreshToken"');
  expect(execute.mock.calls[1]).toContain(hashToken(session.refreshToken));
  expect(execute.mock.calls[1]).not.toContain(session.refreshToken);
  expect(transaction).not.toHaveBeenCalled();
});
test('rotation locks user then family, consumes once and stores new hash', async () => {
  query.mockResolvedValueOnce([family]);
  const result = await rotateAccountSession(token);
  expect(sql(query.mock.calls[1])).toContain('"User"');
  expect(sql(query.mock.calls[2])).toContain('"AccountSession"');
  expect(sql(execute.mock.calls[0])).toContain('t."revokedAt" IS NULL');
  expect(execute.mock.calls[0]).toContain(hashToken(token));
  // Consumir, avanzar la ventana y emitir el sucesor son tres escrituras.
  expect(execute).toHaveBeenCalledTimes(3);
  const idleAdvances = execute.mock.calls.filter(call => sql(call).includes('SET "idleExpiresAt"'));
  expect(idleAdvances).toHaveLength(1);
  const idleSql = sql(idleAdvances[0]);
  for (const fragment of ['SET "idleExpiresAt"', '"expiresAt" = LEAST', '"absoluteExpiresAt"',
    'COALESCE("idleExpiresAt", "expiresAt") > clock_timestamp()', 'COALESCE("absoluteExpiresAt", "expiresAt") > clock_timestamp()']) {
    expect(idleSql).toContain(fragment);
  }
  expect(execute.mock.calls[2]).toContain(hashToken(result!.refreshToken));
  expect(execute.mock.calls[2]).not.toContain(result!.refreshToken);
});
test('losing rotation does not insert a token', async () => {
  query.mockResolvedValueOnce([family]);
  execute.mockResolvedValueOnce(0);
  expect(await rotateAccountSession(token)).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
});
test('response preparation occurs inside the transaction and errors propagate', async () => {
  query.mockResolvedValueOnce([family]);
  const failure = new Error('signing failed');
  const prepare = jest.fn(async (_tx, session) => {
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls.filter(call => sql(call).includes('SET "idleExpiresAt"'))).toHaveLength(1);
    expect(execute.mock.calls[2]).toContain(hashToken(session.refreshToken));
    throw failure;
  });
  await expect(rotateAccountSessionPrepared(token, prepare)).rejects.toBe(failure);
  expect(prepare).toHaveBeenCalledTimes(1);
});
test('a consumed credential never invokes response preparation', async () => {
  query.mockResolvedValueOnce([family]);
  execute.mockResolvedValueOnce(0);
  const prepare = jest.fn();
  expect(await rotateAccountSessionPrepared(token, prepare)).toBeNull();
  expect(prepare).not.toHaveBeenCalled();
});
test('logout accepts historical hash without requiring active refresh', async () => {
  query.mockResolvedValueOnce([family]);
  await revokeAccountSession(token);
  expect(query.mock.calls[0]).toContain(hashToken(token));
  expect(sql(query.mock.calls[0])).not.toContain('"revokedAt"');
  expect(sql(execute.mock.calls[0])).toContain('UPDATE "AccountSession"');
});

test('logout deletes only the push registrations bound to the revoked session', async () => {
  query.mockResolvedValueOnce([family]);
  await revokeAccountSession(token);
  const deletes = execute.mock.calls.filter(call => sql(call).includes('DELETE FROM'));
  expect(deletes.map(call => sql(call))).toEqual([
    expect.stringContaining('DELETE FROM "PushSubscription"'),
    expect.stringContaining('DELETE FROM "FcmToken"'),
  ]);
  for (const call of deletes) {
    expect(sql(call)).toContain('"userId" = ? AND "sessionId" = ?');
    expect(call.slice(1)).toEqual([family.userId, family.id]);
    expect(sql(call)).not.toContain('OR');
  }
});
test('invalid input and tokens without session are rejected', async () => {
  expect(await rotateAccountSession('short')).toBeNull();
  await revokeAccountSession('short');
  expect(transaction).not.toHaveBeenCalled();
  expect(await rotateAccountSession(token)).toBeNull();
  expect(sql(query.mock.calls[0])).toContain('JOIN "AccountSession"');
});
test('verify checks identity, role, status and expiration', async () => {
  query.mockResolvedValueOnce([family]);
  expect(await verifyAccountSession(family.id, family.userId)).toBe(true);
  const text = sql(query.mock.calls[0]);
  for (const fragment of ['"revokedAt" IS NULL', 'COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()',
    'COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()', '"role" IN', "'INACTIVE'", 's."userId" = ?']) expect(text).toContain(fragment);
  expect(await verifyAccountSession('bad', 'user')).toBe(false);
});
test('socket authorization checks session, exact role/status and restaurant ownership in one query', async () => {
  query.mockResolvedValueOnce([family]);
  expect(await verifySocketAccountSession(family.id, family.userId, 'RESTAURANT')).toBe(true);
  const text = sql(query.mock.calls[0]);
  for (const fragment of ['JOIN "User"', '"revokedAt" IS NULL', 'COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()',
    'COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()', '"role"::text = ?', '"status" IN', 'EXISTS', '"Restaurant"', '"userId" = ?']) {
    expect(text).toContain(fragment);
  }
  expect(query.mock.calls[0]).toContain('RESTAURANT');
  expect(await verifySocketAccountSession(family.id, family.userId, 'ADMIN')).toBe(false);
});
test('database errors propagate', async () => {
  transaction.mockRejectedValueOnce(new Error('database unavailable'));
  await expect(rotateAccountSession(token)).rejects.toThrow('database unavailable');
  query.mockRejectedValueOnce(new Error('database unavailable'));
  await expect(verifyAccountSession(family.id, 'user')).rejects.toThrow('database unavailable');
});
