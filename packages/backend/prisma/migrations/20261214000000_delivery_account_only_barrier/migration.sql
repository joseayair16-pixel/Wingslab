-- A release permanently opts this order out of legacy bearer access.
-- This table is not a claim and is never removed on assignment or token renewal.
CREATE TABLE "DeliveryAccountOnlyBarrier" (
  "orderId" TEXT PRIMARY KEY REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC')
);
