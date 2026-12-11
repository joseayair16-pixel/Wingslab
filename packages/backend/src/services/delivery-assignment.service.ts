import { RESTAURANT_ID } from '../config/single-restaurant';
import { AppError } from '../errors/app-error';
import { generateDeliveryPin } from './delivery-pin';
import { lockOwnDeliveryOrder } from './own-delivery-lock';
import { PrismaClient } from '@prisma/client';

type Actor = { kind: 'driver'; subject: string } | { kind: 'restaurant'; subject: string; driverId: string };

export async function listRestaurantDeliveryAssignments(db: Pick<PrismaClient, '$queryRaw'>, subject: string) {
  return db.$queryRaw<Array<{ orderId: string; driverId: string; driverName: string; status: string; claimVersion: string }>>`
    SELECT o."id" AS "orderId", d."id" AS "driverId",
      concat_ws(' ', u."name", NULLIF(u."lastName", '')) AS "driverName", o."status", c."claimVersion"
    FROM "QrDeliveryClaim" c
    JOIN "Order" o ON o."id" = c."orderId"
    JOIN "Restaurant" r ON r."id" = o."restaurantId"
    JOIN "User" ru ON ru."id" = r."userId"
    JOIN "Driver" d ON d."id" = c."driverId" AND d."restaurantId" = r."id"
    JOIN "User" u ON u."id" = d."userId"
    WHERE r."id" = ${RESTAURANT_ID} AND ru."id" = ${subject}
      AND r."status" = 'ACTIVE' AND ru."status" = 'ACTIVE' AND ru."role" = 'RESTAURANT'
      AND o."fulfillmentType" = 'DELIVERY' AND o."status" IN ('PREPARING', 'READY', 'IN_TRANSIT')
    ORDER BY c."claimedAt", o."id"
  `;
}

/** Replace an observed claim, never release it to an unclaimed bearer token. */
export async function reassignOwnDelivery(db: any, orderId: string, subject: string, driverId: string, expectedVersion: string) {
  return db.$transaction(async (tx: any) => {
    await lockOwnDeliveryOrder(tx, orderId);
    const rows = await tx.$queryRaw`
      SELECT o."id", u."id" AS "driverUserId"
      FROM "Order" o
      JOIN "Restaurant" r ON r."id" = o."restaurantId"
      JOIN "User" ru ON ru."id" = r."userId"
      JOIN "Driver" d ON d."restaurantId" = r."id"
      JOIN "User" u ON u."id" = d."userId"
      WHERE o."id" = ${orderId} AND r."id" = ${RESTAURANT_ID}
        AND ru."id" = ${subject} AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
        AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
        AND d."id" = ${driverId} AND d."status" = 'ACTIVE'
        AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE'
        AND o."fulfillmentType" = 'DELIVERY' AND o."status" IN ('PREPARING', 'READY')
        AND o."deliveredByRestaurant" = true AND o."driverId" IS NULL AND o."supportRestaurantId" IS NULL
      FOR UPDATE OF o, r, ru, d, u
    `;
    if (!rows[0]) throw new AppError(409, 'REASSIGN_UNAVAILABLE', 'Reasignación no disponible.');
    const previous = await tx.$queryRaw`
      SELECT "driverId", "claimVersion" FROM "QrDeliveryClaim"
      WHERE "orderId" = ${orderId} AND "claimVersion" = ${expectedVersion}::uuid
        AND "driverId" <> ${driverId}
      FOR UPDATE
    `;
    if (!previous[0]) throw new AppError(409, 'CLAIM_CHANGED', 'El reclamo cambió; actualiza la lista.');
    const updated = await tx.$queryRaw`
      UPDATE "QrDeliveryClaim"
      SET "driverId" = ${driverId}
      WHERE "orderId" = ${orderId} AND "claimVersion" = ${expectedVersion}::uuid
        AND "driverId" <> ${driverId}
      RETURNING "orderId", "claimVersion"
    `;
    if (!updated[0]) throw new AppError(409, 'CLAIM_CHANGED', 'El reclamo cambió; actualiza la lista.');
    const auditCount = await tx.$executeRaw`
      INSERT INTO "DeliveryReassignmentAudit"
        ("orderId", "restaurantId", "actorUserId", "oldDriverId", "newDriverId", "oldVersion", "newVersion")
      VALUES (${orderId}, ${RESTAURANT_ID}, ${subject}, ${previous[0].driverId}, ${driverId},
        ${previous[0].claimVersion}::uuid, ${updated[0].claimVersion}::uuid)
    `;
    if (auditCount !== 1) throw new Error('Reassignment audit not recorded');
    return { ...updated[0], ...(rows[0].driverUserId ? { notificationUserId: rows[0].driverUserId } : {}) };
  });
}

/** The caller authenticates the actor; all mutable authorization is rechecked under locks. */
export async function assignOwnDelivery(db: any, orderId: string, actor: Actor) {
  return db.$transaction(async (tx: any) => {
    await lockOwnDeliveryOrder(tx, orderId);
    const rows = await tx.$queryRaw`
      SELECT o."id", o."status", o."paymentMethod", o."deliveryPin", o."handoverPin", d."id" AS "driverId", u."id" AS "driverUserId"
      FROM "Order" o
      JOIN "Restaurant" r ON r."id" = o."restaurantId"
      JOIN "User" ru ON ru."id" = r."userId"
      JOIN "Driver" d ON d."restaurantId" = r."id"
      JOIN "User" u ON u."id" = d."userId"
      WHERE o."id" = ${orderId} AND r."id" = ${RESTAURANT_ID}
        AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
        AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
        AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE' AND d."status" = 'ACTIVE'
        AND (${actor.kind === 'driver'} AND u."id" = ${actor.subject}
          OR ${actor.kind === 'restaurant'} AND ru."id" = ${actor.subject}
             AND d."id" = ${actor.kind === 'restaurant' ? actor.driverId : ''})
        AND o."fulfillmentType" = 'DELIVERY' AND o."status" IN ('PREPARING', 'READY')
        AND o."driverId" IS NULL AND o."supportRestaurantId" IS NULL
      FOR UPDATE OF o, r, ru, d, u
    `;
    const row = rows[0];
    if (!row) throw new AppError(409, 'CLAIM_UNAVAILABLE', 'Asignación no disponible.');
    const claimed = await tx.$queryRaw`
      INSERT INTO "QrDeliveryClaim" ("orderId", "driverId")
      VALUES (${orderId}, ${row.driverId})
      ON CONFLICT ("orderId") DO NOTHING
      RETURNING "orderId"
    `;
    if (!claimed[0]) {
      const existing = await tx.$queryRaw`
        SELECT "orderId" FROM "QrDeliveryClaim"
        WHERE "orderId" = ${orderId} AND "driverId" = ${row.driverId}
        FOR UPDATE
      `;
      if (!existing[0]) throw new AppError(409, 'CLAIM_CONFLICT', 'El pedido ya tiene un reclamo.');
    }
    await tx.order.update({
      where: { id: orderId },
      data: {
        deliveredByRestaurant: true,
        ...(row.status === 'READY' && row.paymentMethod !== 'CASH' && !row.deliveryPin
          ? { deliveryPin: row.handoverPin || generateDeliveryPin() } : {}),
      },
    });
    return { orderId, ...(actor.kind === 'restaurant' && claimed[0]
      ? { notificationUserId: row.driverUserId } : {}) };
  });
}
