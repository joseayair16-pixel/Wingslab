import { RESTAURANT_ID } from '../config/single-restaurant';
import { AppError } from '../errors/app-error';
import { hashToken } from '../utils/crypto';
import { lockOwnDeliveryOrder } from './own-delivery-lock';

type SqlTransaction = {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: any[]): Promise<unknown>;
};
type Database = {
  $transaction<T>(fn: (tx: SqlTransaction) => Promise<T>): Promise<T>;
};

/**
 * Internal primitive only: caller must verify a DRIVER session with the
 * wingslab-driver-account scope and pass its authenticated subject, never a
 * user-supplied driver ID. Existing bearer-token endpoints do not enforce this
 * claim; this function must not be exposed until that is addressed.
 */
export async function claimQrDelivery(db: Database, subject: string, token: string) {
  if (!subject || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
  }
  const digest = hashToken(token);
  return db.$transaction(async tx => {
    // Discover only the lock key. Authorization is repeated after taking it.
    const candidates = await tx.$queryRaw<Array<{ orderId: string }>>`
      SELECT "orderId" FROM "DeliveryToken" WHERE "token" = ${digest}
    `;
    if (!candidates[0]) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
    await lockOwnDeliveryOrder(tx, candidates[0].orderId);
    // Lock all rows whose state authorizes the claim. Concurrent revocation,
    // order transitions, account deactivation and claims serialize here.
    const rows = await tx.$queryRaw<Array<{ orderId: string; driverId: string }>>`
      SELECT o."id" AS "orderId", d."id" AS "driverId"
      FROM "DeliveryToken" t
      JOIN "Order" o ON o."id" = t."orderId"
      JOIN "Restaurant" r ON r."id" = o."restaurantId"
      JOIN "User" ru ON ru."id" = r."userId"
      JOIN "Driver" d ON d."restaurantId" = r."id"
      JOIN "User" u ON u."id" = d."userId"
      WHERE t."token" = ${digest} AND o."id" = ${candidates[0].orderId} AND t."expiresAt" > clock_timestamp()
        AND r."id" = ${RESTAURANT_ID} AND r."status" = 'ACTIVE'
        AND r."hasOwnDelivery" = true AND ru."status" = 'ACTIVE' AND ru."role" = 'RESTAURANT'
        AND u."id" = ${subject} AND u."status" = 'ACTIVE' AND u."role" = 'DRIVER'
        AND d."status" = 'ACTIVE'
        AND o."fulfillmentType" = 'DELIVERY' AND o."status" IN ('READY', 'IN_TRANSIT')
        AND o."deliveredByRestaurant" = true AND o."driverId" IS NULL
        AND o."supportRestaurantId" IS NULL
      FOR UPDATE OF t, o, r, ru, d, u
    `;
    const row = rows[0];
    if (!row) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
    // The first query may have waited on a lock until after expiration.
    const valid = await tx.$queryRaw<Array<{ valid: boolean }>>`
      SELECT true AS "valid" FROM "DeliveryToken"
      WHERE "token" = ${digest} AND "expiresAt" > clock_timestamp()
    `;
    if (!valid[0]) throw new AppError(404, 'CLAIM_UNAVAILABLE', 'Reclamo no disponible.');
    // The primary key is the final arbiter even if another writer ignores
    // the row locks. A retry by the same driver is a no-op.
    const claimed = await tx.$queryRaw<Array<{ orderId: string; driverId: string; claimedAt: Date }>>`
      INSERT INTO "QrDeliveryClaim" ("orderId", "driverId")
      VALUES (${row.orderId}, ${row.driverId})
      ON CONFLICT ("orderId") DO UPDATE SET "driverId" = "QrDeliveryClaim"."driverId"
      WHERE "QrDeliveryClaim"."driverId" = EXCLUDED."driverId"
      RETURNING "orderId", "driverId", "claimedAt"
    `;
    if (!claimed[0]) throw new AppError(409, 'CLAIM_CONFLICT', 'El pedido ya tiene un reclamo.');
    return claimed[0];
  });
}
