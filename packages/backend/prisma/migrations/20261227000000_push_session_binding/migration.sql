-- Cada dispositivo push queda ligado a la sesión que lo registró para que el
-- logout/expiración de esa sesión detenga los envíos incluso si el cliente se
-- cierra antes de completar la desvinculación.
ALTER TABLE "PushSubscription" ADD COLUMN "sessionId" TEXT;
ALTER TABLE "FcmToken" ADD COLUMN "sessionId" TEXT;

CREATE INDEX "PushSubscription_sessionId_idx" ON "PushSubscription"("sessionId");
CREATE INDEX "PushSubscription_userId_sessionId_idx" ON "PushSubscription"("userId", "sessionId");
CREATE INDEX "FcmToken_sessionId_idx" ON "FcmToken"("sessionId");
CREATE INDEX "FcmToken_userId_sessionId_idx" ON "FcmToken"("userId", "sessionId");

-- Las escrituras legacy acotadas por sesión guardan bindingId = operationId del
-- fence. Recuperamos la sesión de esos registros históricos para no perder
-- notificaciones de dispositivos que siguen con sesión activa.
UPDATE "PushSubscription" AS ps
SET "sessionId" = s."id"
FROM "PushRegistrationFence" AS f, "AccountSession" AS s
WHERE ps."sessionId" IS NULL
  AND ps."bindingId" IS NOT NULL
  AND f."operationId" = ps."bindingId"
  AND s."id" = f."sessionId"
  AND s."userId" = ps."userId";

-- Los registros que no pueden acreditar una sesión vigente se descartan: los
-- clientes activos vuelven a registrar su suscripción con la sesión vigente al
-- abrir o volver a primer plano. Nunca deben seguir recibiendo tras un logout.
DELETE FROM "PushSubscription" AS ps
WHERE ps."sessionId" IS NULL
   OR NOT (
     EXISTS (
       SELECT 1 FROM "AccountSession" AS s
       WHERE s."id" = ps."sessionId" AND s."userId" = ps."userId"
         AND s."revokedAt" IS NULL
         AND COALESCE(s."idleExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
         AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
     )
     OR EXISTS (
       SELECT 1 FROM "WingslabDriverSession" AS s
       WHERE s."id" = ps."sessionId" AND s."userId" = ps."userId"
         AND s."revokedAt" IS NULL
         AND COALESCE(s."idleExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
         AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
     )
   );

DELETE FROM "FcmToken" AS ft
WHERE ft."sessionId" IS NULL
   OR NOT (
     EXISTS (
       SELECT 1 FROM "AccountSession" AS s
       WHERE s."id" = ft."sessionId" AND s."userId" = ft."userId"
         AND s."revokedAt" IS NULL
         AND COALESCE(s."idleExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
         AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
     )
     OR EXISTS (
       SELECT 1 FROM "WingslabDriverSession" AS s
       WHERE s."id" = ft."sessionId" AND s."userId" = ft."userId"
         AND s."revokedAt" IS NULL
         AND COALESCE(s."idleExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
         AND COALESCE(s."absoluteExpiresAt", s."expiresAt") > CURRENT_TIMESTAMP
     )
   );
