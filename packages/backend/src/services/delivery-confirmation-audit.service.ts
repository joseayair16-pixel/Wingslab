type SqlClient = {
  $executeRaw(strings: TemplateStringsArray, ...values: any[]): Promise<number>;
  $queryRaw<T>(strings: TemplateStringsArray, ...values: any[]): Promise<T>;
};

type Confirmation = {
  orderId: string;
  restaurantId: string;
  actorUserId: string;
  actorType: 'AUTHENTICATED_DRIVER' | 'RESTAURANT' | 'RESTAURANT_EMERGENCY';
  confirmedAt: Date;
};

/**
 * Call only inside the transaction that locked and changed this order to
 * DELIVERED, after a successful conditional update. actorUserId must be taken
 * from the authenticated session, never the request body. The caller remains
 * responsible for authorization, emergency reason and all delivery checks.
 * Any failure must propagate and roll back the order transition.
 */
export async function recordDeliveryConfirmation(tx: SqlClient, confirmation: Confirmation): Promise<void> {
  const { orderId, restaurantId, actorUserId, actorType, confirmedAt } = confirmation;
  if (!orderId || !restaurantId || !actorUserId || !Number.isFinite(confirmedAt.getTime()) ||
      !['AUTHENTICATED_DRIVER', 'RESTAURANT', 'RESTAURANT_EMERGENCY'].includes(actorType)) {
    throw new Error('Invalid delivery confirmation');
  }
  const inserted = await tx.$executeRaw`
    INSERT INTO "DeliveryConfirmationAudit" ("orderId", "restaurantId", "actorUserId", "actorType", "confirmedAt")
    SELECT o."id", o."restaurantId", ${actorUserId}, ${actorType}::"DeliveryConfirmationActor", o."deliveredAt"
    FROM "Order" o
    JOIN "Restaurant" r ON r."id" = o."restaurantId"
    WHERE o."id" = ${orderId} AND o."restaurantId" = ${restaurantId}
      AND o."status" = 'DELIVERED' AND o."deliveredByRestaurant" = true
      AND o."deliveredAt" = ${confirmedAt}
      AND (
        (${actorType} IN ('RESTAURANT', 'RESTAURANT_EMERGENCY') AND r."userId" = ${actorUserId})
        OR (${actorType} = 'AUTHENTICATED_DRIVER' AND EXISTS (
          SELECT 1 FROM "QrDeliveryClaim" c
          JOIN "Driver" d ON d."id" = c."driverId"
          WHERE c."orderId" = o."id" AND d."restaurantId" = o."restaurantId"
            AND d."userId" = ${actorUserId}
        ))
      )
  `;
  if (inserted !== 1) throw new Error('Delivery confirmation actor or order mismatch');
}

/**
 * The caller must resolve timeZone from authoritative restaurant settings;
 * there is deliberately no default. Counts only audited driver confirmations,
 * not legacy, anonymous QR or restaurant confirmations.
 */
export async function countDriverConfirmationsToday(
  db: SqlClient,
  input: { restaurantId: string; actorUserId: string; timeZone: string; now?: Date },
): Promise<number> {
  const { restaurantId, actorUserId, timeZone } = input;
  const now = input.now ?? new Date();
  if (!restaurantId || !actorUserId || !timeZone || !Number.isFinite(now.getTime())) {
    throw new Error('Restaurant, driver, timezone and valid time are required');
  }
  // Validate before reaching SQL. PostgreSQL also validates the zone.
  new Intl.DateTimeFormat('en', { timeZone }).format(now);
  const rows = await db.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*)::bigint AS "count" FROM "DeliveryConfirmationAudit"
    WHERE "restaurantId" = ${restaurantId} AND "actorUserId" = ${actorUserId}
      AND "actorType" = 'AUTHENTICATED_DRIVER'
      AND "confirmedAt" >= ((((${now}::timestamptz AT TIME ZONE ${timeZone})::date)::timestamp AT TIME ZONE ${timeZone}) AT TIME ZONE 'UTC')
      AND "confirmedAt" < ((((${now}::timestamptz AT TIME ZONE ${timeZone})::date + 1)::timestamp AT TIME ZONE ${timeZone}) AT TIME ZONE 'UTC')
  `;
  const count = Number(rows[0].count);
  if (!Number.isSafeInteger(count)) throw new Error('Delivery count exceeds safe integer range');
  return count;
}
