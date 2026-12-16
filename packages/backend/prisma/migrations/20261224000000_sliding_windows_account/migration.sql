-- Sliding idle window with an absolute ceiling. Nullable so a mixed-version
-- deployment keeps the legacy 30-day behaviour via COALESCE in readers.
ALTER TABLE "AccountSession"
  ADD COLUMN "idleExpiresAt" TIMESTAMP(3),
  ADD COLUMN "absoluteExpiresAt" TIMESTAMP(3);

UPDATE "AccountSession"
SET "absoluteExpiresAt" = "createdAt" + INTERVAL '90 days',
    "idleExpiresAt" = LEAST("expiresAt", "createdAt" + INTERVAL '30 days');

CREATE INDEX "AccountSession_absoluteExpiresAt_idx" ON "AccountSession"("absoluteExpiresAt");
CREATE INDEX "AccountSession_idleExpiresAt_idx" ON "AccountSession"("idleExpiresAt");
