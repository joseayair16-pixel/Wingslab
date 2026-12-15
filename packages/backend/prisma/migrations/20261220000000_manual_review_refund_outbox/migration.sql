-- Bandeja de revisión de pagos acreditados fuera de horario: se registra la
-- resolución del intento y se crea un outbox de reembolso sin pedido (sinPedido).
BEGIN;

ALTER TABLE "CheckoutPaymentIntent"
    ADD COLUMN IF NOT EXISTS "reviewDecision" TEXT,
    ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "reviewedBy" TEXT,
    ADD COLUMN IF NOT EXISTS "reviewNote" TEXT;

CREATE TABLE IF NOT EXISTS "ManualReviewRefund" (
    "id" TEXT NOT NULL,
    "intentId" UUID NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "providerOrderId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ManualReviewRefund_pkey" PRIMARY KEY ("id")
);

-- Una sola solicitud por intento, aunque se resuelva dos veces o concurran workers.
CREATE UNIQUE INDEX IF NOT EXISTS "ManualReviewRefund_intentId_key"
    ON "ManualReviewRefund"("intentId");
CREATE UNIQUE INDEX IF NOT EXISTS "ManualReviewRefund_idempotencyKey_key"
    ON "ManualReviewRefund"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "ManualReviewRefund_state_nextAttemptAt_idx"
    ON "ManualReviewRefund"("state", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "CheckoutPaymentIntent_restaurantId_state_idx"
    ON "CheckoutPaymentIntent"("restaurantId", "state");

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wingslab_local') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "ManualReviewRefund" TO wingslab_local;
    END IF;
END
$$;

COMMIT;
