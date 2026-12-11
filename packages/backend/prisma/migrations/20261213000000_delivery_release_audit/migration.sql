-- Additive only; do not apply to a shared database without a deployment review.
CREATE TABLE "DeliveryReleaseAudit" (
  "oldVersion" UUID PRIMARY KEY,
  "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "restaurantId" TEXT NOT NULL REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorKind" TEXT NOT NULL CHECK ("actorKind" IN ('restaurant', 'driver')),
  "oldDriverId" TEXT NOT NULL REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC')
);
CREATE INDEX "DeliveryReleaseAudit_orderId_recordedAt_idx" ON "DeliveryReleaseAudit" ("orderId", "recordedAt");
