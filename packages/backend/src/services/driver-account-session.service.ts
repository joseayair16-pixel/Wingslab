import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { hashDriverRefreshToken, newDriverRefreshToken } from './driver-session-token';
import { ABSOLUTE_INTERVAL_SQL, IDLE_INTERVAL_SQL } from '../config/session-windows';

const IDLE_WINDOW = Prisma.sql`COALESCE(s."idleExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
      AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP`;
export const DRIVER_ACCESS_SECONDS = 15 * 60;
const credentialHash = (password: string) => createHash('sha256').update(password).digest('hex');

type SessionRow = { id: string; userId: string; credentialHash: string; password: string };
type QueryDb = Pick<typeof prisma, '$queryRaw' | '$executeRaw'>;

// All reads check live membership, restaurant and credential state.
async function findSession(db: QueryDb, predicate: { id?: string; hash?: string }, lock = false): Promise<SessionRow | null> {
  const rows = await db.$queryRaw<SessionRow[]>`
    SELECT s."id", s."userId", s."credentialHash", u."password"
    FROM "WingslabDriverSession" s
    JOIN "User" u ON u."id" = s."userId"
    JOIN "Driver" d ON d."userId" = u."id"
    JOIN "Restaurant" r ON r."id" = d."restaurantId"
    JOIN "User" ru ON ru."id" = r."userId"
    WHERE (${predicate.id ?? null}::text IS NULL OR s."id" = ${predicate.id ?? null})
      AND (${predicate.hash ?? null}::text IS NULL OR s."refreshHash" = ${predicate.hash ?? null})
      AND s."revokedAt" IS NULL AND ${IDLE_WINDOW}
      AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
      AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID} AND r."status" = 'ACTIVE'
      AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
    ${lock ? Prisma.sql`FOR UPDATE OF s` : Prisma.empty}
  `;
  const row = rows[0];
  return row && row.credentialHash === credentialHash(row.password) ? row : null;
}

/** Create only if the credentials and account still match the login check. */
export async function createDriverAccountSession(userId: string, passwordHash: string) {
  const id = randomUUID();
  const refreshToken = newDriverRefreshToken();
  const hash = hashDriverRefreshToken(refreshToken)!;
  const created = await prisma.$transaction(async tx => {
    // Lock in the same order as restaurant deactivation: driver, then user.
    const drivers = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT d."id" FROM "Driver" d WHERE d."userId" = ${userId} FOR UPDATE
    `;
    if (drivers.length !== 1) return 0;
    const users = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT u."id" FROM "User" u WHERE u."id" = ${userId} FOR UPDATE
    `;
    if (users.length !== 1) return 0;
    const inserted = await tx.$executeRaw`
    INSERT INTO "WingslabDriverSession" ("id", "userId", "refreshHash", "credentialHash", "expiresAt", "idleExpiresAt", "absoluteExpiresAt")
    SELECT ${id}, u."id", ${hash}, ${credentialHash(passwordHash)},
      LEAST(CURRENT_TIMESTAMP + ${IDLE_INTERVAL_SQL}, CURRENT_TIMESTAMP + ${ABSOLUTE_INTERVAL_SQL}),
      CURRENT_TIMESTAMP + ${IDLE_INTERVAL_SQL}, CURRENT_TIMESTAMP + ${ABSOLUTE_INTERVAL_SQL}
    FROM "User" u JOIN "Driver" d ON d."userId" = u."id"
    JOIN "Restaurant" r ON r."id" = d."restaurantId"
    JOIN "User" ru ON ru."id" = r."userId"
    WHERE u."id" = ${userId} AND u."password" = ${passwordHash}
      AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
      AND d."status" = 'ACTIVE' AND r."id" = ${RESTAURANT_ID} AND r."status" = 'ACTIVE'
      AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
    `;
    if (inserted === 1) {
      await tx.$executeRaw`INSERT INTO "WingslabDriverSessionToken" ("hash", "sessionId") VALUES (${hash}, ${id})`;
      const windows = await tx.$queryRaw<Array<{ refreshExpiresAt: Date; absoluteExpiresAt: Date }>>`
        SELECT "expiresAt" AS "refreshExpiresAt",
          COALESCE("absoluteExpiresAt", "expiresAt") AS "absoluteExpiresAt"
        FROM "WingslabDriverSession" WHERE "id" = ${id}`;
      if (!windows[0]) throw new Error('Driver session creation failed');
      return windows[0];
    }
    return null;
  });
  return created ? { id, userId, refreshToken, ...created } : null;
}

/** The row lock serializes refresh and logout; only one use of a secret wins. */
export async function rotateDriverAccountSession(token: unknown, userActive = true) {
  const hash = hashDriverRefreshToken(token);
  if (!hash) return null;
  return prisma.$transaction(async tx => {
    const session = await findSession(tx, { hash }, true);
    if (!session) return null;
    const refreshToken = newDriverRefreshToken();
    const nextHash = hashDriverRefreshToken(refreshToken)!;
    // Extender la ventana de inactividad en cada rotación REAL, nunca por timer.
    const advanced = userActive ? await tx.$executeRaw`
      UPDATE "WingslabDriverSession"
         SET "idleExpiresAt" = CURRENT_TIMESTAMP + ${IDLE_INTERVAL_SQL},
             "expiresAt" = LEAST(CURRENT_TIMESTAMP + ${IDLE_INTERVAL_SQL}, COALESCE("absoluteExpiresAt", "expiresAt"))
       WHERE "id" = ${session.id} AND "revokedAt" IS NULL
         AND COALESCE("idleExpiresAt", "expiresAt") > CURRENT_TIMESTAMP
         AND COALESCE("absoluteExpiresAt", "expiresAt") > CURRENT_TIMESTAMP
    ` : 1;
    if (advanced !== 1) return null;
    const changed = await tx.$executeRaw`
      UPDATE "WingslabDriverSession" SET "refreshHash" = ${nextHash}
      WHERE "id" = ${session.id} AND "refreshHash" = ${hash}
        AND "revokedAt" IS NULL
        AND COALESCE("idleExpiresAt", "expiresAt") > CURRENT_TIMESTAMP
        AND COALESCE("absoluteExpiresAt", "expiresAt") > CURRENT_TIMESTAMP
    `;
    if (changed !== 1) throw new Error('Driver session rotation failed');
    await tx.$executeRaw`INSERT INTO "WingslabDriverSessionToken" ("hash", "sessionId") VALUES (${nextHash}, ${session.id})`;
    const windows = await tx.$queryRaw<Array<{ expiresAt: Date; absoluteExpiresAt: Date }>>`
      SELECT "expiresAt", COALESCE("absoluteExpiresAt", "expiresAt") AS "absoluteExpiresAt"
      FROM "WingslabDriverSession" WHERE "id" = ${session.id}`;
    if (!windows[0]) throw new Error('Driver session rotation failed');
    return { id: session.id, userId: session.userId, refreshToken,
      refreshExpiresAt: windows[0].expiresAt, absoluteExpiresAt: windows[0].absoluteExpiresAt };
  }, { isolationLevel: 'Serializable' });
}

export async function validateDriverAccountSession(id: unknown, userId: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || typeof userId !== 'string' || !userId) return false;
  const session = await findSession(prisma, { id });
  return !!session && session.userId === userId;
}

export async function revokeDriverAccountSession(id: string, userId: string): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`
      UPDATE "WingslabDriverSession" SET "revokedAt" = COALESCE("revokedAt", CURRENT_TIMESTAMP)
      WHERE "id" = ${id} AND "userId" = ${userId}
    `;
    await tx.$executeRaw`DELETE FROM "PushSubscription"
      WHERE "userId" = ${userId} AND "sessionId" = ${id}`;
    await tx.$executeRaw`DELETE FROM "FcmToken"
      WHERE "userId" = ${userId} AND "sessionId" = ${id}`;
  }, { isolationLevel: 'ReadCommitted' });
}

/** Allows logout after the short-lived access token has expired. */
export async function revokeDriverAccountSessionByRefresh(token: unknown): Promise<boolean> {
  const hash = hashDriverRefreshToken(token);
  if (!hash) return false;
  return prisma.$transaction(async tx => {
    // The mapping exists before rotation starts and is never overwritten.
    // Lock the family row, not the changing refreshHash. READ COMMITTED ensures
    // that after waiting for a concurrent rotation, the subsequent update sees
    // its committed state. Historical hashes only grant revocation.
    const rows = await tx.$queryRaw<Array<{ id: string; userId: string }>>`
      SELECT s."id", s."userId" FROM "WingslabDriverSessionToken" t
      JOIN "WingslabDriverSession" s ON s."id" = t."sessionId"
      WHERE t."hash" = ${hash}
        AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
      FOR UPDATE OF s
    `;
    if (rows.length !== 1) return false;
    const session = rows[0];
    await tx.$executeRaw`
      UPDATE "WingslabDriverSession" SET "revokedAt" = COALESCE("revokedAt", CURRENT_TIMESTAMP)
      WHERE "id" = ${session.id}
    `;
    await tx.$executeRaw`DELETE FROM "PushSubscription"
      WHERE "userId" = ${session.userId} AND "sessionId" = ${session.id}`;
    await tx.$executeRaw`DELETE FROM "FcmToken"
      WHERE "userId" = ${session.userId} AND "sessionId" = ${session.id}`;
    return true;
  }, { isolationLevel: 'ReadCommitted' });
}
