/** Run only with scripts/wingslab-test-account-session-postgres.sh. */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashToken } from '../utils/crypto';

const mockPrisma: any = {};
jest.mock('../config/database', () => ({ prisma: mockPrisma }));

let db: PrismaClient;
let service: typeof import('./account-session.service');
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
};

beforeAll(async () => {
  const url = new URL(process.env.ACCOUNT_SESSION_TEST_DATABASE_URL || '');
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username !== 'account_session_test' || url.password !== 'account_session_test' ||
      url.pathname !== '/account_session_test' ||
      [...url.searchParams.keys()].some(key => key !== 'connection_limit')) {
    throw new Error('Refusing non-dedicated account session test database URL');
  }
  db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const identity = await db.$queryRaw<Array<{ database: string; username: string }>>`
    SELECT current_database() AS database, current_user AS username`;
  if (identity[0]?.database !== 'account_session_test' || identity[0]?.username !== 'account_session_test') {
    throw new Error('Unexpected PostgreSQL identity');
  }
  const tables = await db.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'`;
  if (tables[0].count !== 0n) throw new Error('Refusing nonempty test database');
  await db.$executeRawUnsafe(`CREATE TABLE "User" (
    "id" TEXT PRIMARY KEY, "password" TEXT, "role" TEXT NOT NULL, "status" TEXT NOT NULL
  )`);
  await db.$executeRawUnsafe(`CREATE TABLE "AccountSession" (
    "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id"),
    "expiresAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await db.$executeRawUnsafe(`CREATE TABLE "RefreshToken" (
    "id" TEXT PRIMARY KEY, "token" TEXT NOT NULL UNIQUE,
    "userId" TEXT NOT NULL REFERENCES "User"("id"),
    "sessionId" TEXT NOT NULL REFERENCES "AccountSession"("id"),
    "expiresAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3)
  )`);
  await db.$executeRawUnsafe(readFileSync(join(__dirname,
    '../../prisma/migrations/20261216000000_account_refresh_recovery/migration.sql'), 'utf8'));
  const slidingMigration = readFileSync(join(__dirname,
    '../../prisma/migrations/20261224000000_sliding_windows_account/migration.sql'), 'utf8');
  for (const statement of slidingMigration.split(';').map(value => value.trim()).filter(Boolean)) {
    await db.$executeRawUnsafe(statement);
  }
  process.env.WINGSLAB_REFRESH_RECOVERY_KEY = Buffer.alloc(32, 7).toString('base64url');
  service = require('./account-session.service');
});

afterAll(async () => { if (db) await db.$disconnect(); });
beforeEach(async () => {
  await db.$executeRaw`DELETE FROM "RefreshToken"`;
  await db.$executeRaw`DELETE FROM "AccountSession"`;
  await db.$executeRaw`DELETE FROM "User"`;
  await db.$executeRaw`INSERT INTO "User" VALUES ('u', 'old-hash', 'CUSTOMER', 'ACTIVE'), ('v', 'hash-v', 'RESTAURANT', 'ACTIVE')`;
  mockPrisma.$transaction = db.$transaction.bind(db);
  mockPrisma.$queryRaw = db.$queryRaw.bind(db);
});

// Pause the first service transaction after PostgreSQL grants its User lock.
function pauseFirstUserLock() {
  const locked = deferred();
  const release = deferred();
  let first = true;
  mockPrisma.$transaction = (fn: any, options: any) => db.$transaction(async tx => {
    const intercept = first;
    first = false;
    return fn({
      $executeRaw: tx.$executeRaw.bind(tx),
      $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const result = await (tx.$queryRaw as any)(strings, ...values);
        if (intercept && strings.join('?').includes('FROM "User"') && strings.join('?').includes('FOR UPDATE')) {
          locked.resolve();
          await release.promise;
        }
        return result;
      },
    });
  }, { ...options, timeout: 10000 });
  return { locked: locked.promise, release: release.resolve };
}

// Check an actual server-side lock wait, not merely timing of a Promise.
async function waitForBlockedTransaction() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%FOR UPDATE%'`;
    if (rows[0].count > 0n) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Expected a PostgreSQL lock wait');
}

test.each(['rotate-first', 'logout-first'])('rotate/logout: %s', async order => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  const gate = pauseFirstUserLock();
  const first = order === 'rotate-first'
    ? service.rotateAccountSession(initial.refreshToken)
    : service.revokeAccountSession(initial.refreshToken);
  await gate.locked;
  const second = order === 'rotate-first'
    ? service.revokeAccountSession(initial.refreshToken)
    : service.rotateAccountSession(initial.refreshToken);
  try { await waitForBlockedTransaction(); } finally { gate.release(); }
  const [a, b] = await Promise.all([first, second]);
  const rotated = order === 'rotate-first' ? a : b;
  if (order === 'rotate-first') expect(rotated).toBeTruthy();
  else expect(rotated).toBeNull();
  expect(await service.verifyAccountSession(initial.id, 'u')).toBe(false);
  if (rotated) expect(await service.rotateAccountSession(rotated.refreshToken)).toBeNull();
});

test('two concurrent rotations consume the token once', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  const gate = pauseFirstUserLock();
  const first = service.rotateAccountSession(initial.refreshToken);
  await gate.locked;
  const second = service.rotateAccountSession(initial.refreshToken);
  try { await waitForBlockedTransaction(); } finally { gate.release(); }
  const results = await Promise.all([first, second]);
  expect(results.filter(Boolean)).toHaveLength(1);
  const rows = await db.$queryRaw<Array<{ token: string; revokedAt: Date | null }>>`
    SELECT "token", "revokedAt" FROM "RefreshToken" WHERE "sessionId" = ${initial.id}`;
  expect(rows).toHaveLength(2);
  expect(rows.find(row => row.token === hashToken(initial.refreshToken))?.revokedAt).not.toBeNull();
  expect(rows.filter(row => row.revokedAt === null)).toHaveLength(1);
});

test.each([false, true])('rotation extends idle window, but never the absolute limit (operation=%s)', async useOperation => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  await db.$executeRaw`UPDATE "AccountSession" SET "idleExpiresAt" = clock_timestamp() + INTERVAL '1 day',
    "expiresAt" = clock_timestamp() + INTERVAL '1 day', "absoluteExpiresAt" = clock_timestamp() + INTERVAL '5 days'
    WHERE "id" = ${initial.id}`;
  const operation = useOperation ? Buffer.alloc(32, 21).toString('base64url') : undefined;
  const rotated = await service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation);
  expect(rotated).not.toBeNull();
  const rows = await db.$queryRaw<Array<{ idle: Date; expires: Date; absolute: Date }>>`
    SELECT "idleExpiresAt" AS idle, "expiresAt" AS expires, "absoluteExpiresAt" AS absolute
    FROM "AccountSession" WHERE "id" = ${initial.id}`;
  expect(rows[0].idle.getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
  expect(rows[0].expires.getTime()).toBe(rows[0].absolute.getTime());
  if (operation) {
    const idle = rows[0].idle.getTime();
    expect(await service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation)).not.toBeNull();
    const after = await db.$queryRaw<Array<{ idle: Date }>>`SELECT "idleExpiresAt" AS idle FROM "AccountSession" WHERE "id" = ${initial.id}`;
    expect(after[0].idle.getTime()).toBe(idle);
  }
});

test('expired idle session cannot rotate and logout can still revoke it', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  await db.$executeRaw`UPDATE "AccountSession" SET "idleExpiresAt" = clock_timestamp() - INTERVAL '1 second'
    WHERE "id" = ${initial.id}`;
  expect(await service.rotateAccountSession(initial.refreshToken)).toBeNull();
  expect(await service.verifyAccountSession(initial.id, 'u')).toBe(false);
  await service.revokeAccountSession(initial.refreshToken);
  const rows = await db.$queryRaw<Array<{ revoked: Date | null }>>`
    SELECT "revokedAt" AS revoked FROM "AccountSession" WHERE "id" = ${initial.id}`;
  expect(rows[0].revoked).not.toBeNull();
});

test('background refresh rotates without extending the idle window', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  await db.$executeRaw`UPDATE "AccountSession" SET "idleExpiresAt" = clock_timestamp() + INTERVAL '1 day',
    "expiresAt" = clock_timestamp() + INTERVAL '1 day' WHERE "id" = ${initial.id}`;
  const before = await db.$queryRaw<Array<{ idle: Date }>>`
    SELECT "idleExpiresAt" AS idle FROM "AccountSession" WHERE "id" = ${initial.id}`;
  const operation = Buffer.alloc(32, 22).toString('base64url');
  expect(await service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation, false)).not.toBeNull();
  const after = await db.$queryRaw<Array<{ idle: Date }>>`
    SELECT "idleExpiresAt" AS idle FROM "AccountSession" WHERE "id" = ${initial.id}`;
  expect(after[0].idle.getTime()).toBe(before[0].idle.getTime());
});

test('concurrent idempotent rotations recover the same successor without storing secrets', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  const operation = Buffer.alloc(32, 11).toString('base64url');
  const rotate = () => service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation);
  const gate = pauseFirstUserLock();
  const first = rotate();
  await gate.locked;
  const second = rotate();
  try { await waitForBlockedTransaction(); } finally { gate.release(); }
  const [a, b] = await Promise.all([first, second]);
  expect(a?.refreshToken).toBe(b?.refreshToken);
  expect(a?.refreshToken).toHaveLength(64);
  const rows = await db.$queryRaw<Array<{ token: string; recoveryOperationHash: string | null }>>`
    SELECT "token", "recoveryOperationHash" FROM "RefreshToken" WHERE "sessionId" = ${initial.id}`;
  expect(rows).toHaveLength(2);
  expect(JSON.stringify(rows)).not.toContain(operation);
  expect(JSON.stringify(rows)).not.toContain(a!.refreshToken);
  const other = Buffer.alloc(32, 12).toString('base64url');
  expect(await service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, other)).toBeNull();
  await service.revokeAccountSession(initial.refreshToken);
  expect(await rotate()).toBeNull();
});

test('expired recovery cannot replay a consumed credential', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  const operation = Buffer.alloc(32, 13).toString('base64url');
  const rotate = () => service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation);
  expect(await rotate()).not.toBeNull();
  await db.$executeRaw`UPDATE "RefreshToken" SET "recoveryExpiresAt" = clock_timestamp() - INTERVAL '1 second'
    WHERE "token" = ${hashToken(initial.refreshToken)}`;
  expect(await rotate()).toBeNull();
});

test('idempotent replay cannot revive a successor already consumed', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  const operation = Buffer.alloc(32, 14).toString('base64url');
  const rotate = () => service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation);
  const next = (await rotate())!;
  expect(await service.rotateAccountSession(next.refreshToken)).not.toBeNull();
  expect(await rotate()).toBeNull();
});

test.each(['rotate-first', 'logout-first'])('idempotent refresh/logout race: %s', async order => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  const operation = Buffer.alloc(32, 15).toString('base64url');
  const rotate = () => service.rotateAccountSessionPrepared(initial.refreshToken, async (_tx, session) => session, operation);
  const gate = pauseFirstUserLock();
  const first = order === 'rotate-first' ? rotate() : service.revokeAccountSession(initial.refreshToken);
  await gate.locked;
  const second = order === 'rotate-first' ? service.revokeAccountSession(initial.refreshToken) : rotate();
  try { await waitForBlockedTransaction(); } finally { gate.release(); }
  await Promise.all([first, second]);
  expect(await rotate()).toBeNull();
  expect(await service.verifyAccountSession(initial.id, 'u')).toBe(false);
});

test('password reset holding the user lock prevents creation with stale credentials', async () => {
  const locked = deferred();
  const release = deferred();
  const reset = db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = 'u' FOR UPDATE`;
    await tx.$executeRaw`UPDATE "User" SET "password" = 'new-hash' WHERE "id" = 'u'`;
    locked.resolve();
    await release.promise;
  }, { timeout: 10000 });
  await locked.promise;
  const creation = service.createAccountSession('u', 'old-hash');
  try { await waitForBlockedTransaction(); } finally { release.resolve(); }
  await reset;
  expect(await creation).toBeNull();
  expect(await service.createAccountSession('u', 'new-hash')).not.toBeNull();
});

test('creation holding the user lock completes before a reset revokes existing sessions', async () => {
  const gate = pauseFirstUserLock();
  const creation = service.createAccountSession('u', 'old-hash');
  await gate.locked;
  const reset = db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = 'u' FOR UPDATE`;
    await tx.$executeRaw`UPDATE "User" SET "password" = 'new-hash' WHERE "id" = 'u'`;
    await tx.$executeRaw`UPDATE "AccountSession" SET "revokedAt" = clock_timestamp() WHERE "userId" = 'u' AND "revokedAt" IS NULL`;
  }, { timeout: 10000 });
  try { await waitForBlockedTransaction(); } finally { gate.release(); }
  const created = await creation;
  expect(created).not.toBeNull();
  await reset;
  expect(await service.verifyAccountSession(created!.id, 'u')).toBe(false);
  expect(await service.rotateAccountSession(created!.refreshToken)).toBeNull();
});

test('rotation rollback restores old token when successor insert fails', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  mockPrisma.$transaction = (fn: any, options: any) => db.$transaction(tx => fn({
    $queryRaw: tx.$queryRaw.bind(tx),
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (strings.join('?').includes('INSERT INTO "RefreshToken"')) throw new Error('synthetic failure');
      return (tx.$executeRaw as any)(strings, ...values);
    },
  }), options);
  await expect(service.rotateAccountSession(initial.refreshToken)).rejects.toThrow('synthetic failure');
  const rows = await db.$queryRaw<Array<{ token: string; revokedAt: Date | null }>>`
    SELECT "token", "revokedAt" FROM "RefreshToken" WHERE "sessionId" = ${initial.id}`;
  expect(rows).toEqual([{ token: hashToken(initial.refreshToken), revokedAt: null }]);
  mockPrisma.$transaction = db.$transaction.bind(db);
  expect(await service.rotateAccountSession(initial.refreshToken)).not.toBeNull();
});

test('response preparation failure rolls back the successor and permits retry', async () => {
  const initial = (await service.createAccountSession('u', 'old-hash'))!;
  await expect(service.rotateAccountSessionPrepared(initial.refreshToken, async () => {
    throw new Error('synthetic signing failure');
  })).rejects.toThrow('synthetic signing failure');
  const rows = await db.$queryRaw<Array<{ token: string; revokedAt: Date | null }>>`
    SELECT "token", "revokedAt" FROM "RefreshToken" WHERE "sessionId" = ${initial.id}`;
  expect(rows).toEqual([{ token: hashToken(initial.refreshToken), revokedAt: null }]);
  expect(await service.rotateAccountSession(initial.refreshToken)).not.toBeNull();
});

test('logout is family-scoped, including another session of the same user', async () => {
  const a = (await service.createAccountSession('u', 'old-hash'))!;
  const b = (await service.createAccountSession('u', 'old-hash'))!;
  const c = (await service.createAccountSession('v', 'hash-v'))!;
  expect(await service.verifyAccountSession(a.id, 'v')).toBe(false);
  const rotated = (await service.rotateAccountSession(a.refreshToken))!;
  await service.revokeAccountSession(a.refreshToken);
  expect(await service.rotateAccountSession(rotated.refreshToken)).toBeNull();
  expect(await service.verifyAccountSession(a.id, 'u')).toBe(false);
  expect(await service.verifyAccountSession(b.id, 'u')).toBe(true);
  expect(await service.verifyAccountSession(c.id, 'v')).toBe(true);
  expect(await service.rotateAccountSession(b.refreshToken)).not.toBeNull();
  expect(await service.rotateAccountSession(c.refreshToken)).not.toBeNull();
});
