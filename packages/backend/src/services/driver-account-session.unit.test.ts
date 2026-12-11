import { createHash } from 'node:crypto';
import { prisma } from '../config/database';
import { newDriverRefreshToken, hashDriverRefreshToken } from './driver-session-token';
import { revokeDriverAccountSessionByRefresh, rotateDriverAccountSession, validateDriverAccountSession } from './driver-account-session.service';

describe('driver session ledger (isolated)', () => {
  const id = '12345678-1234-1234-1234-123456789012';
  const password = 'bcrypt-hash';
  const credentialHash = createHash('sha256').update(password).digest('hex');
  afterEach(() => jest.restoreAllMocks());

  it('uses a serializable, locked, conditional one-use rotation without persisting the secret', async () => {
    const token = newDriverRefreshToken();
    const query = jest.fn().mockResolvedValue([{ id, userId: 'driver', password, credentialHash }]);
    const execute = jest.fn().mockResolvedValue(1);
    const transaction = jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);
    const result = await rotateDriverAccountSession(token);
    expect(result?.refreshToken).not.toBe(token);
    expect(transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable' });
    expect(query.mock.calls[0][0].join(' ')).toContain('WingslabDriverSession');
    const updateParams = execute.mock.calls[0].slice(1);
    expect(updateParams).toContain(hashDriverRefreshToken(token));
    expect(updateParams).toContain(hashDriverRefreshToken(result!.refreshToken));
    expect(updateParams).not.toContain(token);
    expect(updateParams).not.toContain(result!.refreshToken);
    expect(execute.mock.calls[1][0].join(' ')).toContain('WingslabDriverSessionToken');
    expect(execute.mock.calls[1].slice(1)).toContain(hashDriverRefreshToken(result!.refreshToken));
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
    const query = jest.fn().mockResolvedValue([{ id }]);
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
  });

  it('cannot revoke with an unknown token and does not mutate any family', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const execute = jest.fn();
    jest.spyOn(prisma, '$transaction').mockImplementation(((fn: any) => fn({ $queryRaw: query, $executeRaw: execute })) as any);
    expect(await revokeDriverAccountSessionByRefresh(newDriverRefreshToken())).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });
});
