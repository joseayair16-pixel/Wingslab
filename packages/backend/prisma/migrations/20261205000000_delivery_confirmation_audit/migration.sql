CREATE TYPE "DeliveryConfirmationActor" AS ENUM ('AUTHENTICATED_DRIVER', 'RESTAURANT', 'RESTAURANT_EMERGENCY');

CREATE TABLE "DeliveryConfirmationAudit" (
  "orderId" TEXT NOT NULL,
  "restaurantId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "actorType" "DeliveryConfirmationActor" NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeliveryConfirmationAudit_pkey" PRIMARY KEY ("orderId"),
  CONSTRAINT "DeliveryConfirmationAudit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DeliveryConfirmationAudit_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DeliveryConfirmationAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "DeliveryConfirmationAudit_restaurantId_actorType_actorUserId_confirmedAt_idx"
  ON "DeliveryConfirmationAudit"("restaurantId", "actorType", "actorUserId", "confirmedAt");
