import { createHash } from 'node:crypto';
import { prisma } from '../config/database';
import { ABSOLUTE_INTERVAL_SQL, IDLE_INTERVAL_SQL } from '../config/session-windows';
import { newDriverRefreshToken, hashDriverRefreshToken } from './driver-session-token';
import { createDriverAccountSession, revokeDriverAccountSession, revokeDriverAccountSessionByRefresh, rotateDriverAccountSession, validateDriverAccountSession } from './driver-account-session.service';

describe('driver session ledger (isolated)', () => {
  const id = '12345678-1234-1234-1234-123456789012';
  const password = 'bcrypt-hash';
  const credentialHash = createHash('sha256').update(password).digest('hex');
  afterEach(() => jest.restoreAllMocks());

  it('creates driver expiry windows using database time and returns the stored deadlines', async () => {
    const refreshExpiresAt = new Date('2030-01-01T00:00:00.000Z');
    const absoluteExpiresAt = new Date('2030-03-01T00:00:00.000Z');
    const query = jest.fn()
      .mockResolvedValueOnce([{ id: 'driver-row' }])
      .mockResolvedValueOnce([{ id: 'user-row' }])
      .mockResolvedValueOnce([{ refreshExpiresAt, absoluteExpiresAt }]);
    const execute = jest.fn().mockResolvedValue(1);
    const transaction = jest.spyOn(prisma, '$transaction')
      .mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);

    const session = await createDriverAccountSession('driver', password);
    expect(session).toMatchObject({ refreshExpiresAt, absoluteExpiresAt });
    expect(transaction.mock.calls[0][1]).toBeUndefined();
    const insert = execute.mock.calls.find(call => call[0].join(' ').includes('INSERT INTO "WingslabDriverSession"'));
    expect(insert).toBeDefined();
    const sql = insert![0].join(' ');
    expect(sql).toContain('CURRENT_TIMESTAMP');
    expect(insert!.slice(1)).toContain(IDLE_INTERVAL_SQL);
    expect(insert!.slice(1)).toContain(ABSOLUTE_INTERVAL_SQL);
  });

  it('uses a serializable, locked, conditional one-use rotation without persisting the secret', async () => {
    const token = newDriverRefreshToken();
    const query = jest.fn()
      .mockResolvedValueOnce([{ id, userId: 'driver', password, credentialHash }])
      .mockResolvedValueOnce([{ expiresAt: new Date('2030-01-01'), absoluteExpiresAt: new Date('2030-03-01') }]);
    const execute = jest.fn().mockResolvedValue(1);
    const transaction = jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);
    const result = await rotateDriverAccountSession(token);
    expect(result?.refreshToken).not.toBe(token);
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable' });
    expect(query.mock.calls[0][0].join(' ')).toContain('WingslabDriverSession');
    // Avanzar la ventana de inactividad, consumir el refresh y emitir el
    // sucesor son tres escrituras; la ventana se mueve una sola vez.
    expect(execute).toHaveBeenCalledTimes(3);
    const idleAdvances = execute.mock.calls.filter(call => call[0].join(' ').includes('SET "idleExpiresAt"'));
    expect(idleAdvances).toHaveLength(1);
    const idleSql = idleAdvances[0][0].join(' ');
    for (const fragment of ['"expiresAt" = LEAST', '"absoluteExpiresAt"',
      'COALESCE("idleExpiresAt", "expiresAt") > CURRENT_TIMESTAMP',
      'COALESCE("absoluteExpiresAt", "expiresAt") > CURRENT_TIMESTAMP']) expect(idleSql).toContain(fragment);
    const updateParams = execute.mock.calls[1].slice(1);
    expect(updateParams).toContain(hashDriverRefreshToken(token));
    expect(updateParams).toContain(hashDriverRefreshToken(result!.refreshToken));
    expect(updateParams).not.toContain(token);
    expect(updateParams).not.toContain(result!.refreshToken);
    const updateSql = execute.mock.calls[1][0].join(' ');
    for (const fragment of ['COALESCE("idleExpiresAt", "expiresAt") > CURRENT_TIMESTAMP',
      'COALESCE("absoluteExpiresAt", "expiresAt") > CURRENT_TIMESTAMP']) expect(updateSql).toContain(fragment);
    expect(execute.mock.calls[2][0].join(' ')).toContain('WingslabDriverSessionToken');
    expect(execute.mock.calls[2].slice(1)).toContain(hashDriverRefreshToken(result!.refreshToken));
  });

  it('rejects malformed tokens and changed passwords before mutation', async () => {
    const query = jest.fn().mockResolvedValue([{ id, userId: 'driver', password: 'changed', credentialHash }]);
    const execute = jest.fn();
    const transaction = jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);
    expect(await rotateDriverAccountSession('bad')).toBeNull();
    expect(transaction).not.toHaveBeenCalled();
    expect(await rotateDriverAccountSession(newDriverRefreshToken())).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });

  it('requires the session subject and live credential fingerprint to match', async () => {
    jest.spyOn(prisma, '$queryRaw').mockResolvedValue([{ id, userId: 'driver', password, credentialHash }] as never);
    expect(await validateDriverAccountSession(id, 'driver')).toBe(true);
    expect(await validateDriverAccountSession(id, 'other')).toBe(false);
    expect(await validateDriverAccountSession('bad', 'driver')).toBe(false);
  });

  it('revokes by historical token under a family row lock, without granting refresh', async () => {
    const oldToken = newDriverRefreshToken();
    const query = jest.fn().mockResolvedValue([{ id, userId: 'driver' }]);
    const execute = jest.fn().mockResolvedValue(1);
    const transaction = jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);
    expect(await revokeDriverAccountSessionByRefresh(oldToken)).toBe(true);
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'ReadCommitted' });
    const sql = query.mock.calls[0][0].join('?');
    expect(sql).toContain('WingslabDriverSessionToken');
    expect(sql).toContain('FOR UPDATE OF s');
    expect(query.mock.calls[0].slice(1)).toContain(hashDriverRefreshToken(oldToken));
    expect(execute.mock.calls[0].slice(1)).toContain(id);
    expect(execute.mock.calls[0].slice(1)).not.toContain(oldToken);
    const deletes = execute.mock.calls.slice(1);
    expect(deletes.map(call => call[0].join(' '))).toEqual([
      expect.stringContaining('DELETE FROM "PushSubscription"'),
      expect.stringContaining('DELETE FROM "FcmToken"'),
    ]);
    for (const call of deletes) {
      expect(call.slice(1)).toEqual(['driver', id]);
    }
  });

  it('revokes a driver session by access principal and deletes its push registrations', async () => {
    const execute = jest.fn().mockResolvedValue(1);
    jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $executeRaw: execute })) as any);
    await revokeDriverAccountSession(id, 'driver');
    const statements = execute.mock.calls.map(call => call[0].join(' '));
    expect(statements[0]).toContain('UPDATE "WingslabDriverSession"');
    expect(statements[1]).toContain('DELETE FROM "PushSubscription"');
    expect(statements[2]).toContain('DELETE FROM "FcmToken"');
    for (const call of execute.mock.calls.slice(1)) {
      expect(call.slice(1)).toEqual(['driver', id]);
    }
  });

  it('cannot revoke with an unknown token and does not mutate any family', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const execute = jest.fn();
    jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);
    expect(await revokeDriverAccountSessionByRefresh(newDriverRefreshToken())).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });
});
