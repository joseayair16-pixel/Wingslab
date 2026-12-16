/** Opt-in only: an empty, dedicated local throwaway database. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { createDriverAccountSession, revokeDriverAccountSessionByRefresh, rotateDriverAccountSession, validateDriverAccountSession } from './driver-account-session.service';

jest.mock('../config/database', () => {
  const { PrismaClient: Client } = jest.requireActual('@prisma/client');
  const url = new URL(process.env.DRIVER_SESSION_TEST_DATABASE_URL || '');
  if (process.env.DRIVER_SESSION_TEST_ENABLE !== '1' || url.protocol !== 'postgresql:' ||
      url.hostname !== '127.0.0.1' || !url.port || url.username !== 'driver_session_test' ||
      url.password || url.pathname !== '/driver_session_test' || url.search) {
    throw new Error('Refusing non-dedicated driver session test database');
  }
  return { prisma: new Client({ datasources: { db: { url: url.toString() } } }) };
});

const db = (jest.requireMock('../config/database') as { prisma: PrismaClient }).prisma;

describe('driver session concurrency in disposable PostgreSQL', () => {
  beforeAll(async () => {
    const identity = await db.$queryRaw<Array<{ db: string; username: string; objects: bigint }>>`
      SELECT current_database() db, current_user username,
        (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')) objects`;
    if (identity[0].db !== 'driver_session_test' || identity[0].username !== 'driver_session_test' || identity[0].objects !== 0n) {
      throw new Error('Refusing nonempty or unexpected test database');
    }
    for (const sql of [
      'CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "password" TEXT NOT NULL, "role" TEXT NOT NULL, "status" TEXT NOT NULL)',
      'CREATE TABLE "Restaurant" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "status" TEXT NOT NULL)',
      'CREATE TABLE "Driver" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "restaurantId" TEXT NOT NULL, "status" TEXT NOT NULL)',
    ]) await db.$executeRawUnsafe(sql);
    for (const migration of ['20261210000000_driver_account_sessions', '20261211000000_driver_session_token_history',
      '20261224000001_sliding_windows_driver']) {
      const sql = readFileSync(join(__dirname, '../../prisma/migrations', migration, 'migration.sql'), 'utf8');
      for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    }
    await db.$executeRaw`INSERT INTO "User" VALUES ('owner','x','RESTAURANT','ACTIVE'), ('driver','synthetic-hash','DRIVER','ACTIVE')`;
    await db.$executeRaw`INSERT INTO "Restaurant" VALUES (${RESTAURANT_ID}, 'owner', 'ACTIVE')`;
    await db.$executeRaw`INSERT INTO "Driver" VALUES ('d','driver',${RESTAURANT_ID},'ACTIVE')`;
  });
  afterAll(async () => { await db.$disconnect(); });

  it('revokes the successor after the previous refresh has already rotated', async () => {
    const session = (await createDriverAccountSession('driver', 'synthetic-hash'))!;
    const successor = (await rotateDriverAccountSession(session.refreshToken))!;
    expect(await rotateDriverAccountSession(session.refreshToken)).toBeNull();
    expect(await revokeDriverAccountSessionByRefresh(session.refreshToken)).toBe(true);
    expect(await rotateDriverAccountSession(successor.refreshToken)).toBeNull();
    expect(await validateDriverAccountSession(session.id, 'driver')).toBe(false);
  });

  it('serializes concurrent logout and refresh without leaving a usable successor', async () => {
    for (let i = 0; i < 12; i++) {
      const session = (await createDriverAccountSession('driver', 'synthetic-hash'))!;
      const [rotation, revoked] = await Promise.all([
        rotateDriverAccountSession(session.refreshToken).catch(() => null),
        revokeDriverAccountSessionByRefresh(session.refreshToken),
      ]);
      expect(revoked).toBe(true);
      expect(await validateDriverAccountSession(session.id, 'driver')).toBe(false);
      if (rotation) expect(await rotateDriverAccountSession(rotation.refreshToken)).toBeNull();
    }
  });

  it('extends the idle window but clamps expiry at the absolute limit', async () => {
    const session = (await createDriverAccountSession('driver', 'synthetic-hash'))!;
    await db.$executeRaw`UPDATE "WingslabDriverSession" SET "idleExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '1 day',
      "expiresAt" = CURRENT_TIMESTAMP + INTERVAL '1 day', "absoluteExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '5 days'
      WHERE "id" = ${session.id}`;
    expect(await rotateDriverAccountSession(session.refreshToken)).not.toBeNull();
    const rows = await db.$queryRaw<Array<{ idle: Date; expires: Date; absolute: Date }>>`
      SELECT "idleExpiresAt" AS idle, "expiresAt" AS expires, "absoluteExpiresAt" AS absolute
      FROM "WingslabDriverSession" WHERE "id" = ${session.id}`;
    expect(rows[0].idle.getTime()).toBeGreaterThan(Date.now() + 29 * 86400000);
    expect(rows[0].expires.getTime()).toBe(rows[0].absolute.getTime());
  });

  it('does not renew an idle-expired session but permits its revocation', async () => {
    const session = (await createDriverAccountSession('driver', 'synthetic-hash'))!;
    await db.$executeRaw`UPDATE "WingslabDriverSession" SET "idleExpiresAt" = CURRENT_TIMESTAMP - INTERVAL '1 second'
      WHERE "id" = ${session.id}`;
    expect(await rotateDriverAccountSession(session.refreshToken)).toBeNull();
    expect(await validateDriverAccountSession(session.id, 'driver')).toBe(false);
    expect(await revokeDriverAccountSessionByRefresh(session.refreshToken)).toBe(true);
  });

  it('background refresh does not extend the idle window', async () => {
    const session = (await createDriverAccountSession('driver', 'synthetic-hash'))!;
    await db.$executeRaw`UPDATE "WingslabDriverSession" SET "idleExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '1 day',
      "expiresAt" = CURRENT_TIMESTAMP + INTERVAL '1 day' WHERE "id" = ${session.id}`;
    const before = await db.$queryRaw<Array<{ idle: Date }>>`
      SELECT "idleExpiresAt" AS idle FROM "WingslabDriverSession" WHERE "id" = ${session.id}`;
    expect(await rotateDriverAccountSession(session.refreshToken, false)).not.toBeNull();
    const after = await db.$queryRaw<Array<{ idle: Date }>>`
      SELECT "idleExpiresAt" AS idle FROM "WingslabDriverSession" WHERE "id" = ${session.id}`;
    expect(after[0].idle.getTime()).toBe(before[0].idle.getTime());
  });
});
