-- Application-level audit of successful restaurant reassignment only.
-- Restrict deletes to preserve references; no customer data is stored.
CREATE TABLE "DeliveryReassignmentAudit" (
  "newVersion" UUID PRIMARY KEY,
  "oldVersion" UUID NOT NULL,
  "orderId" TEXT NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "restaurantId" TEXT NOT NULL REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorUserId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "oldDriverId" TEXT NOT NULL REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "newDriverId" TEXT NOT NULL REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
  CONSTRAINT "DeliveryReassignmentAudit_distinct_versions" CHECK ("oldVersion" <> "newVersion"),
  CONSTRAINT "DeliveryReassignmentAudit_distinct_drivers" CHECK ("oldDriverId" <> "newDriverId")
);
CREATE INDEX "DeliveryReassignmentAudit_orderId_recordedAt_idx" ON "DeliveryReassignmentAudit" ("orderId", "recordedAt");
