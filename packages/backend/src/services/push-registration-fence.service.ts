import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '../config/database';

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Input = {
  kind: 'fcm' | 'web';
  identifier: string;
  userId: string;
  sessionId: string;
  operationId: string;
  expectedRevision: string;
  /** Server-constructed canonical representation of the requested mutation. */
  payload: string;
  tombstone: boolean;
  /** Optional stricter role check, evaluated under the locked database row. */
  requiredRole?: 'RESTAURANT';
};
type Outcome =
  | { status: 'applied' | 'replayed'; revision: string }
  | { status: 'conflict'; revision: string }
  | { status: 'unauthorized' };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const pushResourceHash = (kind: 'fcm' | 'web', identifier: string) =>
  digest(JSON.stringify([kind, identifier]));

/**
 * Transactional primitive for authenticated versioned registration routes.
 * Callers construct `payload` server-side and run only database mutations in
 * `apply`; clients must durably persist operationId and expectedRevision first.
 */
export async function withPushRegistrationFence(
  input: Input,
  apply: (tx: Tx) => Promise<void>,
): Promise<Outcome> {
  if (!uuid.test(input.sessionId) || !uuid.test(input.operationId) ||
      !input.userId || !input.identifier || input.identifier.length > 4096 ||
      !/^(0|[1-9][0-9]{0,18})$/.test(input.expectedRevision) ||
      BigInt(input.expectedRevision) >= 9223372036854775807n) throw new Error('Invalid push fence input');
  const resourceHash = pushResourceHash(input.kind, input.identifier);
  const payloadHash = digest(JSON.stringify([input.userId, input.kind, input.identifier, input.payload, input.tombstone]));

  return prisma.$transaction(async tx => {
    // Same order as account logout: User, then AccountSession.
    const users = await tx.$queryRaw<Array<{ id: string; role: string }>>`
      SELECT "id", "role" FROM "User" WHERE "id" = ${input.userId}
        AND "role" IN ('CUSTOMER', 'RESTAURANT') AND "status" <> 'INACTIVE' FOR UPDATE`;
    if (!users.length || (input.requiredRole && users[0].role !== input.requiredRole)) return { status: 'unauthorized' } as const;
    const sessions = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "AccountSession"
      WHERE "id" = ${input.sessionId} AND "userId" = ${input.userId}
        AND "revokedAt" IS NULL
        AND COALESCE("idleExpiresAt", "expiresAt") > clock_timestamp()
        AND COALESCE("absoluteExpiresAt", "expiresAt") > clock_timestamp() FOR UPDATE`;
    if (!sessions.length) return { status: 'unauthorized' } as const;
    await tx.$executeRaw`
      INSERT INTO "PushRegistrationFence" ("resourceHash")
      VALUES (${resourceHash}) ON CONFLICT ("resourceHash") DO NOTHING`;
    const rows = await tx.$queryRaw<Array<{
      revision: bigint; operationId: string | null; sessionId: string | null; payloadHash: string | null;
    }>>`
      SELECT "revision", "operationId", "sessionId", "payloadHash"
      FROM "PushRegistrationFence" WHERE "resourceHash" = ${resourceHash} FOR UPDATE`;
    const row = rows[0];
    if (row.operationId === input.operationId) {
      if (row.sessionId === input.sessionId && row.payloadHash === payloadHash &&
          row.revision === BigInt(input.expectedRevision) + 1n) {
        return { status: 'replayed', revision: row.revision.toString() } as const;
      }
      return { status: 'conflict', revision: row.revision.toString() } as const;
    }
    if (row.revision !== BigInt(input.expectedRevision)) {
      return { status: 'conflict', revision: row.revision.toString() } as const;
    }
    await apply(tx);
    await tx.$executeRaw`
      UPDATE "PushRegistrationFence" SET "revision" = "revision" + 1,
        "operationId" = ${input.operationId}, "sessionId" = ${input.sessionId},
        "payloadHash" = ${payloadHash}, "tombstone" = ${input.tombstone},
        "updatedAt" = clock_timestamp() WHERE "resourceHash" = ${resourceHash}`;
    return { status: 'applied', revision: (row.revision + 1n).toString() } as const;
  }, { isolationLevel: 'ReadCommitted' });
}

/**
 * Serializes legacy account-session writers with V2 writers. This prevents an
 * older open tab from changing a subscription without advancing its fence.
 */
export async function withLegacyWebPushWrite(
  input: { endpoint: string; userId: string; sessionId: string; payload: string; tombstone: boolean },
  apply: (tx: Tx, bindingId: string) => Promise<void>,
): Promise<{ bindingId: string; revision: string } | null> {
  if (!uuid.test(input.sessionId) || !input.userId || !input.endpoint || input.endpoint.length > 4096) {
    throw new Error('Invalid legacy push fence input');
  }
  const resourceHash = pushResourceHash('web', input.endpoint);
  const operationId = randomUUID();
  const payloadHash = digest(JSON.stringify([
    input.userId, 'web', input.endpoint, input.payload, input.tombstone,
  ]));
  return prisma.$transaction(async tx => {
    const users = await tx.$queryRaw<Array<{ id: string; role: string }>>`
      SELECT "id", "role" FROM "User" WHERE "id" = ${input.userId}
        AND "role" IN ('CUSTOMER', 'RESTAURANT') AND "status" <> 'INACTIVE' FOR UPDATE`;
    if (!users.length) return null;
    const sessions = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "AccountSession"
      WHERE "id" = ${input.sessionId} AND "userId" = ${input.userId}
        AND "revokedAt" IS NULL
        AND COALESCE("idleExpiresAt", "expiresAt") > clock_timestamp()
        AND COALESCE("absoluteExpiresAt", "expiresAt") > clock_timestamp() FOR UPDATE`;
    if (!sessions.length) return null;
    await tx.$executeRaw`
      INSERT INTO "PushRegistrationFence" ("resourceHash")
      VALUES (${resourceHash}) ON CONFLICT ("resourceHash") DO NOTHING`;
    const rows = await tx.$queryRaw<Array<{ revision: bigint }>>`
      SELECT "revision" FROM "PushRegistrationFence"
      WHERE "resourceHash" = ${resourceHash} FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new Error('Push registration fence missing');
    await apply(tx, operationId);
    await tx.$executeRaw`
      UPDATE "PushRegistrationFence" SET "revision" = "revision" + 1,
        "operationId" = ${operationId}, "sessionId" = ${input.sessionId},
        "payloadHash" = ${payloadHash}, "tombstone" = ${input.tombstone},
        "updatedAt" = clock_timestamp() WHERE "resourceHash" = ${resourceHash}`;
    return { bindingId: operationId, revision: (row.revision + 1n).toString() };
  }, { isolationLevel: 'ReadCommitted' });
}
