CREATE TABLE "ScheduledEffectOutbox" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ScheduledEffectOutbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ScheduledEffectOutbox_decision_check" CHECK ("decision" IN ('RELEASE', 'REJECT')),
    CONSTRAINT "ScheduledEffectOutbox_channel_check" CHECK ("channel" IN ('QUEUE', 'SOCKET', 'PUSH')),
    CONSTRAINT "ScheduledEffectOutbox_status_check" CHECK ("status" IN ('PENDING', 'PROCESSING', 'DELIVERED'))
);
CREATE UNIQUE INDEX "ScheduledEffectOutbox_orderId_decision_channel_key"
    ON "ScheduledEffectOutbox"("orderId", "decision", "channel");
CREATE INDEX "ScheduledEffectOutbox_status_nextAttemptAt_idx" ON "ScheduledEffectOutbox"("status", "nextAttemptAt");
CREATE INDEX "ScheduledEffectOutbox_status_leaseUntil_idx" ON "ScheduledEffectOutbox"("status", "leaseUntil");
