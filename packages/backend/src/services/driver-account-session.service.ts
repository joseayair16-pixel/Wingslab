import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { hashDriverRefreshToken, newDriverRefreshToken } from './driver-session-token';

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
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
      AND s."revokedAt" IS NULL AND s."expiresAt" > CURRENT_TIMESTAMP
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
  const expiresAt = new Date(Date.now() + SESSION_MS);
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
    INSERT INTO "WingslabDriverSession" ("id", "userId", "refreshHash", "credentialHash", "expiresAt")
    SELECT ${id}, u."id", ${hash}, ${credentialHash(passwordHash)}, ${expiresAt}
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
    }
    return inserted;
  });
  return created === 1 ? { id, userId, refreshToken, refreshExpiresAt: expiresAt } : null;
}

/** The row lock serializes refresh and logout; only one use of a secret wins. */
export async function rotateDriverAccountSession(token: unknown) {
  const hash = hashDriverRefreshToken(token);
  if (!hash) return null;
  return prisma.$transaction(async tx => {
    const session = await findSession(tx, { hash }, true);
    if (!session) return null;
    const refreshToken = newDriverRefreshToken();
    const nextHash = hashDriverRefreshToken(refreshToken)!;
    const changed = await tx.$executeRaw`
      UPDATE "WingslabDriverSession" SET "refreshHash" = ${nextHash}
      WHERE "id" = ${session.id} AND "refreshHash" = ${hash}
        AND "revokedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP
    `;
    if (changed === 1) {
      await tx.$executeRaw`INSERT INTO "WingslabDriverSessionToken" ("hash", "sessionId") VALUES (${nextHash}, ${session.id})`;
    }
    return changed === 1 ? { id: session.id, userId: session.userId, refreshToken } : null;
  }, { isolationLevel: 'Serializable' });
}

export async function validateDriverAccountSession(id: unknown, userId: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || typeof userId !== 'string' || !userId) return false;
  const session = await findSession(prisma, { id });
  return !!session && session.userId === userId;
}

export async function revokeDriverAccountSession(id: string, userId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "WingslabDriverSession" SET "revokedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${id} AND "userId" = ${userId} AND "revokedAt" IS NULL
  `;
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
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT s."id" FROM "WingslabDriverSessionToken" t
      JOIN "WingslabDriverSession" s ON s."id" = t."sessionId"
      WHERE t."hash" = ${hash} AND s."expiresAt" > CURRENT_TIMESTAMP
      FOR UPDATE OF s
    `;
    if (rows.length !== 1) return false;
    await tx.$executeRaw`
      UPDATE "WingslabDriverSession" SET "revokedAt" = COALESCE("revokedAt", CURRENT_TIMESTAMP)
      WHERE "id" = ${rows[0].id}
    `;
    return true;
  }, { isolationLevel: 'ReadCommitted' });
}
