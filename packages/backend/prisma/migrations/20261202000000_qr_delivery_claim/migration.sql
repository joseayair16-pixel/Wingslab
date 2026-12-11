-- This table is intentionally independent of Order.driverId.
CREATE TABLE "QrDeliveryClaim" (
    "orderId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QrDeliveryClaim_pkey" PRIMARY KEY ("orderId"),
    CONSTRAINT "QrDeliveryClaim_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "QrDeliveryClaim_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "QrDeliveryClaim_driverId_idx" ON "QrDeliveryClaim"("driverId");
