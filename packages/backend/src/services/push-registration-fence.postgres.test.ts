/** Only the dedicated disposable test script may supply this URL. */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockPrisma: any = {};
jest.mock('../config/database', () => ({ prisma: mockPrisma }));

let db: PrismaClient;
let withFence: typeof import('./push-registration-fence.service').withPushRegistrationFence;
let withLegacyWebPushWrite: typeof import('./push-registration-fence.service').withLegacyWebPushWrite;
const sidA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sidB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const opA = '11111111-1111-4111-8111-111111111111';
const opB = '22222222-2222-4222-8222-222222222222';
const opC = '33333333-3333-4333-8333-333333333333';
const base = { kind: 'fcm' as const, identifier: 'test-device', userId: 'a', sessionId: sidA, operationId: opA, expectedRevision: '0', payload: 'register-a', tombstone: false };

beforeAll(async () => {
  const url = new URL(process.env.PUSH_FENCE_TEST_DATABASE_URL || '');
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || !url.port ||
      url.username !== 'push_fence_test' || url.password !== 'push_fence_test' ||
      url.pathname !== '/push_fence_test' ||
      [...url.searchParams.keys()].some(key => key !== 'connection_limit')) {
    throw new Error('Refusing non-dedicated push fence test database');
  }
  db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const identity = await db.$queryRaw<Array<{ database: string; username: string }>>`SELECT current_database() AS database, current_user AS username`;
  if (identity[0]?.database !== 'push_fence_test' || identity[0]?.username !== 'push_fence_test') throw new Error('Unexpected database identity');
  const tables = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'`;
  if (tables[0].count !== 0n) throw new Error('Refusing nonempty test database');
  await db.$executeRawUnsafe(`CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "role" TEXT NOT NULL, "status" TEXT NOT NULL)`);
  await db.$executeRawUnsafe(`CREATE TABLE "AccountSession" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "revokedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3) NOT NULL, "idleExpiresAt" TIMESTAMP(3), "absoluteExpiresAt" TIMESTAMP(3))`);
  await db.$executeRawUnsafe(readFileSync(join(__dirname, '../../prisma/migrations/20261217000000_push_registration_fence/migration.sql'), 'utf8'));
  await db.$executeRawUnsafe(`CREATE TABLE "TestAssociation" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL)`);
  mockPrisma.$transaction = db.$transaction.bind(db);
  withFence = require('./push-registration-fence.service').withPushRegistrationFence;
  withLegacyWebPushWrite = require('./push-registration-fence.service').withLegacyWebPushWrite;
});
afterAll(async () => { if (db) await db.$disconnect(); });
beforeEach(async () => {
  await db.$executeRaw`DELETE FROM "PushRegistrationFence"`;
  await db.$executeRaw`DELETE FROM "TestAssociation"`;
  await db.$executeRaw`DELETE FROM "AccountSession"`;
  await db.$executeRaw`DELETE FROM "User"`;
  await db.$executeRaw`INSERT INTO "User" VALUES ('a','CUSTOMER','ACTIVE'), ('b','RESTAURANT','ACTIVE')`;
  await db.$executeRaw`INSERT INTO "AccountSession" ("id", "userId", "revokedAt", "expiresAt", "idleExpiresAt", "absoluteExpiresAt")
    VALUES (${sidA}, 'a', NULL, clock_timestamp() + interval '1 day', clock_timestamp() + interval '1 day', clock_timestamp() + interval '30 days'),
      (${sidB}, 'b', NULL, clock_timestamp() + interval '1 day', clock_timestamp() + interval '1 day', clock_timestamp() + interval '30 days')`;
});

const applyOwner = (owner: string) => async (tx: any) => {
  await tx.$executeRaw`INSERT INTO "TestAssociation" VALUES ('device', ${owner}) ON CONFLICT ("id") DO UPDATE SET "owner" = ${owner}`;
};
const owner = async () => (await db.$queryRaw<Array<{ owner: string }>>`SELECT "owner" FROM "TestAssociation" WHERE "id" = 'device'`)[0]?.owner;

test('concurrent claims serialize; stale retry cannot overwrite newer identity', async () => {
  const b = { ...base, userId: 'b', sessionId: sidB, operationId: opB, payload: 'register-b' };
  const result = await Promise.all([withFence(base, applyOwner('a')), withFence(b, applyOwner('b'))]);
  expect(result.map(x => x.status).sort()).toEqual(['applied', 'conflict']);
  const winner = result[0].status === 'applied' ? base : b;
  const loser = winner === base ? b : base;
  const next = { ...loser, expectedRevision: '1', operationId: opC };
  expect(await withFence(next, applyOwner(loser.userId))).toEqual({ status: 'applied', revision: '2' });
  expect(await withFence(winner, applyOwner(winner.userId))).toEqual({ status: 'conflict', revision: '2' });
  expect(await owner()).toBe(loser.userId);
});

test('an older request delayed behind a newer committed revision cannot write', async () => {
  let release!: () => void;
  let entered!: () => void;
  const inside = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const newer = { ...base, userId: 'b', sessionId: sidB, operationId: opB, payload: 'register-b' };
  const first = withFence(newer, async tx => {
    await applyOwner('b')(tx);
    entered();
    await gate;
  });
  await inside;
  const delayed = withFence(base, applyOwner('a'));
  release();
  expect(await first).toEqual({ status: 'applied', revision: '1' });
  expect(await delayed).toEqual({ status: 'conflict', revision: '1' });
  expect(await owner()).toBe('b');
});

test('lost response retry is idempotent; altered replay rejected', async () => {
  expect(await withFence(base, applyOwner('a'))).toEqual({ status: 'applied', revision: '1' });
  const callback = jest.fn();
  expect(await withFence(base, callback)).toEqual({ status: 'replayed', revision: '1' });
  expect(callback).not.toHaveBeenCalled();
  expect(await withFence({ ...base, payload: 'tampered' }, callback)).toEqual({ status: 'conflict', revision: '1' });
});

test('tombstone prevents resurrection and rollback keeps prior revision', async () => {
  await withFence(base, applyOwner('a'));
  const deletion = { ...base, operationId: opB, expectedRevision: '1', payload: 'remove', tombstone: true };
  await withFence(deletion, async tx => { await tx.$executeRaw`DELETE FROM "TestAssociation" WHERE "id" = 'device'`; });
  expect(await withFence(base, applyOwner('a'))).toEqual({ status: 'conflict', revision: '2' });
  await expect(withFence({ ...base, operationId: opC, expectedRevision: '2' }, async () => { throw Error('rollback'); })).rejects.toThrow('rollback');
  expect(await withFence({ ...base, operationId: opC, expectedRevision: '2' }, applyOwner('a'))).toEqual({ status: 'applied', revision: '3' });
});

test('revoked session cannot register or replay', async () => {
  await withFence(base, applyOwner('a'));
  await db.$executeRaw`UPDATE "AccountSession" SET "revokedAt" = clock_timestamp() WHERE "id" = ${sidA}`;
  expect(await withFence(base, applyOwner('a'))).toEqual({ status: 'unauthorized' });
});

test('legacy Web Push writes advance the shared V2 fence revision', async () => {
  const endpoint = 'https://web.push.apple.com/test-endpoint';
  const input = {
    endpoint, userId: 'a', sessionId: sidA, payload: 'legacy-register', tombstone: false,
  };
  const result = await withLegacyWebPushWrite(input, async (tx, bindingId) => {
    await tx.$executeRaw`INSERT INTO "TestAssociation" VALUES ('legacy-device', ${bindingId})`;
  });
  expect(result?.revision).toBe('1');
  expect(await withFence({
    kind: 'web', identifier: endpoint, userId: 'a', sessionId: sidA,
    operationId: opA, expectedRevision: '0', payload: 'v2-register', tombstone: false,
  }, async () => { throw new Error('stale V2 writer must not run'); })).toEqual({
    status: 'conflict', revision: '1',
  });
});
