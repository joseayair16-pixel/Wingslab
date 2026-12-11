import { RESTAURANT_ID } from '../config/single-restaurant';
import { AppError } from '../errors/app-error';
import { lockOwnDeliveryOrder } from './own-delivery-lock';

type ReleaseActor = { kind: 'restaurant' | 'driver'; subject: string };

/**
 * Primitive exposed only through the explicitly declared synthetic lab.
 * Competing writers and rollback paths are not safe for shared deployment.
 */
export async function releaseOwnDelivery(db: any, orderId: string, actor: ReleaseActor, expectedVersion: string) {
  return db.$transaction(async (tx: any) => {
    await lockOwnDeliveryOrder(tx, orderId);
    const rows = await tx.$queryRaw`
      SELECT c."driverId", c."claimVersion"
      FROM "Order" o
      JOIN "Restaurant" r ON r."id" = o."restaurantId"
      JOIN "User" ru ON ru."id" = r."userId"
      JOIN "QrDeliveryClaim" c ON c."orderId" = o."id"
      JOIN "Driver" d ON d."id" = c."driverId" AND d."restaurantId" = r."id"
      JOIN "User" u ON u."id" = d."userId"
      WHERE o."id" = ${orderId} AND r."id" = ${RESTAURANT_ID}
        AND r."status" = 'ACTIVE' AND r."hasOwnDelivery" = true
        AND ru."role" = 'RESTAURANT' AND ru."status" = 'ACTIVE'
        AND ((${actor.kind} = 'restaurant' AND ru."id" = ${actor.subject})
          OR (${actor.kind} = 'driver' AND u."id" = ${actor.subject}
            AND u."role" = 'DRIVER' AND u."status" = 'ACTIVE' AND d."status" = 'ACTIVE'))
        AND o."fulfillmentType" = 'DELIVERY' AND o."status" IN ('PREPARING', 'READY')
        AND o."pickedUpAt" IS NULL AND o."deliveredByRestaurant" = true
        AND o."driverId" IS NULL AND o."supportRestaurantId" IS NULL
        AND c."claimVersion" = ${expectedVersion}::uuid
      FOR UPDATE OF o, r, ru, c, d, u
    `;
    if (!rows[0]) throw new AppError(409, 'RELEASE_UNAVAILABLE', 'Liberación no disponible; actualiza la lista.');

    // Sticky account-only barrier, revocation, deletion and audit commit together.
    await tx.$executeRaw`
      INSERT INTO "DeliveryAccountOnlyBarrier" ("orderId") VALUES (${orderId})
      ON CONFLICT ("orderId") DO NOTHING
    `;
    await tx.deliveryToken.deleteMany({ where: { orderId } });
    const deleted = await tx.$executeRaw`
      DELETE FROM "QrDeliveryClaim" WHERE "orderId" = ${orderId}
        AND "claimVersion" = ${expectedVersion}::uuid
    `;
    if (deleted !== 1) throw new AppError(409, 'RELEASE_UNAVAILABLE', 'Liberación no disponible; actualiza la lista.');
    const audited = await tx.$executeRaw`
      INSERT INTO "DeliveryReleaseAudit"
        ("orderId", "restaurantId", "actorUserId", "actorKind", "oldDriverId", "oldVersion")
      VALUES (${orderId}, ${RESTAURANT_ID}, ${actor.subject}, ${actor.kind},
        ${rows[0].driverId}, ${rows[0].claimVersion}::uuid)
    `;
    if (audited !== 1) throw new Error('Release audit not recorded');
    return { orderId };
  });
}
