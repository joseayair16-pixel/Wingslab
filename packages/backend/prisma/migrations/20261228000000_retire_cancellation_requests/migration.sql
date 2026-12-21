-- Retiro del flujo de "solicitud de cancelación por parte del cliente".
-- La cancelación ahora se coordina por el chat del pedido y el restaurante la
-- ejecuta con la cancelación directa existente.
UPDATE "Order"
SET "cancellationRequestedAt" = NULL,
    "cancellationRejectedAt" = NULL,
    "cancellationRequestCount" = 0;

ALTER TABLE "Order" DROP COLUMN "cancellationRequestedAt";
ALTER TABLE "Order" DROP COLUMN "cancellationRejectedAt";
ALTER TABLE "Order" DROP COLUMN "cancellationRequestCount";
