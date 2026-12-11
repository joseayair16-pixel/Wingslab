-- Supports ordered keyset pagination, including confirmations sharing a timestamp.
-- Schedule deployment with care: a regular index build can block writes on large tables.
CREATE INDEX "DeliveryConfirmationAudit_driver_history_idx"
  ON "DeliveryConfirmationAudit"("restaurantId", "actorType", "actorUserId", "confirmedAt", "orderId");
