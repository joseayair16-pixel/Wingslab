import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { prisma } from '../config/database';
import { hashToken } from '../utils/crypto';
import { RESTAURANT_ID } from '../config/single-restaurant';
import { ABSOLUTE_INTERVAL_SQL, IDLE_INTERVAL_SQL } from '../config/session-windows';

type Db = Pick<typeof prisma, '$queryRaw' | '$executeRaw'>;
type Family = { id: string; userId: string };
const validToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{64}$/.test(value);
const newToken = () => randomBytes(48).toString('base64url');
const validOperation = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) &&
  Buffer.from(value, 'base64url').length === 32 && Buffer.from(value, 'base64url').toString('base64url') === value;

// This key is independent of JWT/database encryption keys and must be stable
// across every instance for the entire recovery window. v1 cannot be rotated
// while outstanding recovery records exist.
function recoverySuccessor(token: string, operation: string): string {
  const encoded = process.env.WINGSLAB_REFRESH_RECOVERY_KEY;
  if (!encoded || !validOperation(encoded)) throw new Error('Refresh recovery key unavailable');
  return createHmac('sha384', Buffer.from(encoded, 'base64url'))
    .update('wingslab:account-refresh:v1\0').update(token).update('\0').update(operation)
    .digest('base64url');
}

// Every writer must lock User first, then AccountSession. READ COMMITTED is
// intentional: statements after a blocked lock must see the winner's commit.
async function lockUser(db: Db, userId: string): Promise<void> {
  await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

/** Called inside the transaction that creates the user and profile. */
export async function insertAccountSession(db: Db, userId: string) {
  const id = randomUUID();
  const refreshToken = newToken();
  await db.$executeRaw`INSERT INTO "AccountSession" ("id", "userId", "expiresAt", "idleExpiresAt", "absoluteExpiresAt")
    VALUES (${id}, ${userId},
      LEAST(clock_timestamp() + ${IDLE_INTERVAL_SQL}, clock_timestamp() + ${ABSOLUTE_INTERVAL_SQL}),
      clock_timestamp() + ${IDLE_INTERVAL_SQL}, clock_timestamp() + ${ABSOLUTE_INTERVAL_SQL})`;
  await db.$executeRaw`INSERT INTO "RefreshToken" ("id", "token", "userId", "sessionId", "expiresAt")
    SELECT ${randomUUID()}, ${hashToken(refreshToken)}, "userId", "id", "expiresAt"
    FROM "AccountSession" WHERE "id" = ${id}`;
  return { id, userId, refreshToken };
}
async function familyForToken(db: Db, hash: string): Promise<Family | null> {
  const rows = await db.$queryRaw<Family[]>`
    SELECT s."id", s."userId" FROM "RefreshToken" t
    JOIN "AccountSession" s ON s."id" = t."sessionId" AND s."userId" = t."userId"
    WHERE t."token" = ${hash}`;
  return rows[0] ?? null;
}
async function lockFamily(db: Db, id: string): Promise<void> {
  await db.$queryRaw`SELECT "id" FROM "AccountSession" WHERE "id" = ${id} FOR UPDATE`;
}

/** passwordHash is the exact stored hash verified by the caller, not a password. */
export async function createAccountSession(userId: string, passwordHash: string) {
  const id = randomUUID();
  const refreshToken = newToken();
  return prisma.$transaction(async tx => {
    await lockUser(tx, userId);
    const inserted = await tx.$executeRaw`
      INSERT INTO "AccountSession" ("id", "userId", "expiresAt", "idleExpiresAt", "absoluteExpiresAt")
      SELECT ${id}, u."id",
        LEAST(clock_timestamp() + ${IDLE_INTERVAL_SQL}, clock_timestamp() + ${ABSOLUTE_INTERVAL_SQL}),
        clock_timestamp() + ${IDLE_INTERVAL_SQL}, clock_timestamp() + ${ABSOLUTE_INTERVAL_SQL}
      FROM "User" u
      WHERE u."id" = ${userId} AND u."password" = ${passwordHash}
        AND u."role" IN ('CUSTOMER', 'RESTAURANT') AND u."status" <> 'INACTIVE'`;
    if (inserted !== 1) return null;
    await tx.$executeRaw`
      INSERT INTO "RefreshToken" ("id", "token", "userId", "sessionId", "expiresAt")
      SELECT ${randomUUID()}, ${hashToken(refreshToken)}, "userId", "id", "expiresAt"
      FROM "AccountSession" WHERE "id" = ${id}`;
    return { id, userId, refreshToken };
  }, { isolationLevel: 'ReadCommitted' });
}

type RotationTransaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Solo una rotación REAL mueve la ventana; el replay de recovery no la toca. */
async function advanceIdleWindow(tx: RotationTransaction, sessionId: string): Promise<boolean> {
  const changed = await tx.$executeRaw`
    UPDATE "AccountSession"
       SET "idleExpiresAt" = clock_timestamp() + ${IDLE_INTERVAL_SQL},
           "expiresAt" = LEAST(clock_timestamp() + ${IDLE_INTERVAL_SQL}, COALESCE("absoluteExpiresAt", "expiresAt"))
     WHERE "id" = ${sessionId} AND "revokedAt" IS NULL
       AND COALESCE("idleExpiresAt", "expiresAt") > clock_timestamp()
       AND COALESCE("absoluteExpiresAt", "expiresAt") > clock_timestamp()`;
  return changed === 1;
}


export async function rotateAccountSessionPrepared<T>(
  token: unknown,
  prepare: (tx: RotationTransaction, session: Family & { refreshToken: string }) => Promise<T>,
  operation?: unknown,
  userActive = true,
): Promise<T | null> {
  if (!validToken(token)) return null;
  if (operation !== undefined && !validOperation(operation)) return null;
  const hash = hashToken(token);
  const successor = operation === undefined ? null : recoverySuccessor(token, operation as string);
  const operationHash = operation === undefined ? null : hashToken(operation as string);
  return prisma.$transaction(async tx => {
    const family = await familyForToken(tx, hash);
    if (!family) return null;
    await lockUser(tx, family.userId);
    await lockFamily(tx, family.id);
    if (successor && operationHash) {
      const replay = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT t."id" FROM "RefreshToken" t
        JOIN "AccountSession" s ON s."id" = t."sessionId" AND s."userId" = t."userId"
        JOIN "User" u ON u."id" = s."userId"
        JOIN "RefreshToken" n ON n."sessionId" = s."id" AND n."userId" = s."userId"
          AND n."token" = ${hashToken(successor)} AND n."revokedAt" IS NULL
          AND n."expiresAt" > clock_timestamp()
        WHERE t."token" = ${hash} AND t."sessionId" = ${family.id}
          AND t."recoveryOperationHash" = ${operationHash} AND t."recoveryKeyVersion" = 'v1'
          AND t."recoveryExpiresAt" > clock_timestamp()
          AND s."revokedAt" IS NULL
          AND COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()
          AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()
          AND u."role" IN ('CUSTOMER', 'RESTAURANT') AND u."status" <> 'INACTIVE'`;
      if (replay.length) return prepare(tx, { ...family, refreshToken: successor });
    }
    const changed = operationHash ? await tx.$executeRaw`
      UPDATE "RefreshToken" t SET "revokedAt" = clock_timestamp(),
        "recoveryOperationHash" = ${operationHash},
        "recoveryKeyVersion" = 'v1',
        "recoveryExpiresAt" = LEAST(clock_timestamp() + INTERVAL '24 hours', COALESCE(s."absoluteExpiresAt", s."expiresAt"))
      FROM "AccountSession" s, "User" u
      WHERE t."token" = ${hash} AND t."sessionId" = ${family.id}
        AND t."userId" = s."userId" AND s."id" = t."sessionId"
        AND u."id" = s."userId" AND u."role" IN ('CUSTOMER', 'RESTAURANT')
        AND u."status" <> 'INACTIVE' AND s."revokedAt" IS NULL
        AND COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()
        AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()
        AND t."revokedAt" IS NULL AND t."expiresAt" > clock_timestamp()` : await tx.$executeRaw`
      UPDATE "RefreshToken" t SET "revokedAt" = clock_timestamp()
      FROM "AccountSession" s, "User" u
      WHERE t."token" = ${hash} AND t."sessionId" = ${family.id}
        AND t."userId" = s."userId" AND s."id" = t."sessionId"
        AND u."id" = s."userId" AND u."role" IN ('CUSTOMER', 'RESTAURANT')
        AND u."status" <> 'INACTIVE' AND s."revokedAt" IS NULL
        AND COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()
        AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()
        AND t."revokedAt" IS NULL AND t."expiresAt" > clock_timestamp()`;
    if (changed !== 1) return null;
    // Un refresh de fondo puede renovar acceso, pero no prolonga inactividad.
    // El replay retorna antes y nunca extiende la ventana.
    if (userActive && !await advanceIdleWindow(tx, family.id)) throw new Error('Account session rotation failed');
    const refreshToken = successor ?? newToken();
    await tx.$executeRaw`
      INSERT INTO "RefreshToken" ("id", "token", "userId", "sessionId", "expiresAt")
      SELECT ${randomUUID()}, ${hashToken(refreshToken)}, "userId", "id", "expiresAt"
      FROM "AccountSession" WHERE "id" = ${family.id}`;
    // Preparation failures must roll back consumption and insertion together.
    // Never perform external side effects in this callback.
    return prepare(tx, { ...family, refreshToken });
  }, { isolationLevel: 'ReadCommitted' });
}

export async function rotateAccountSession(token: unknown) {
  return rotateAccountSessionPrepared(token, async (_tx, session) => session);
}

/** Idempotent; even a consumed refresh can revoke its family. */
export async function revokeAccountSession(token: unknown): Promise<void> {
  if (!validToken(token)) return;
  const hash = hashToken(token);
  await prisma.$transaction(async tx => {
    const family = await familyForToken(tx, hash);
    if (!family) return;
    await lockUser(tx, family.userId);
    await lockFamily(tx, family.id);
    await tx.$executeRaw`UPDATE "AccountSession" SET "revokedAt" = COALESCE("revokedAt", clock_timestamp())
      WHERE "id" = ${family.id} AND "userId" = ${family.userId}`;
    // La sesión cerrada deja de recibir notificaciones aunque el cliente no
    // alcance a completar su desvinculación local. Otros dispositivos del
    // mismo usuario conservan sus propias sesiones y suscripciones.
    await tx.$executeRaw`DELETE FROM "PushSubscription"
      WHERE "userId" = ${family.userId} AND "sessionId" = ${family.id}`;
    await tx.$executeRaw`DELETE FROM "FcmToken"
      WHERE "userId" = ${family.userId} AND "sessionId" = ${family.id}`;
  }, { isolationLevel: 'ReadCommitted' });
}

export async function verifyAccountSession(id: unknown, userId: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || typeof userId !== 'string' || !userId || userId.length > 256) return false;
  const rows = await prisma.$queryRaw<Family[]>`
    SELECT s."id", s."userId" FROM "AccountSession" s JOIN "User" u ON u."id" = s."userId"
    WHERE s."id" = ${id} AND s."userId" = ${userId} AND s."revokedAt" IS NULL
      AND COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()
      AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()
      AND u."role" IN ('CUSTOMER', 'RESTAURANT') AND u."status" <> 'INACTIVE'`;
  return rows.length === 1;
}

/**
 * Socket authorization combines live session, user status/role and restaurant
 * ownership in one database round-trip. This replaces separate user, business
 * membership and session queries without caching authorization decisions.
 */
export async function verifySocketAccountSession(
  id: unknown,
  userId: unknown,
  role: unknown,
): Promise<boolean> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) ||
      typeof userId !== 'string' || !userId || userId.length > 256 ||
      (role !== 'CUSTOMER' && role !== 'RESTAURANT')) return false;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT s."id"
    FROM "AccountSession" s
    JOIN "User" u ON u."id" = s."userId"
    WHERE s."id" = ${id} AND s."userId" = ${userId}
      AND s."revokedAt" IS NULL
      AND COALESCE(s."idleExpiresAt", s."expiresAt") > clock_timestamp()
      AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > clock_timestamp()
      AND u."role"::text = ${role} AND u."status" IN ('ACTIVE', 'SUSPENDED')
      AND (
        ${role} = 'CUSTOMER'
        OR EXISTS (
          SELECT 1 FROM "Restaurant" r
          WHERE r."id" = ${RESTAURANT_ID} AND r."userId" = u."id"
        )
      )`;
  return rows.length === 1;
}
