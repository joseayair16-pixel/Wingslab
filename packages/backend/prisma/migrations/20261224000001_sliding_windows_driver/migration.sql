-- Driver sessions get the same two-clock model. Token history rows need no
-- change: revocation and cleanup join through the parent session.
ALTER TABLE "WingslabDriverSession"
  ADD COLUMN "idleExpiresAt" TIMESTAMP(3),
  ADD COLUMN "absoluteExpiresAt" TIMESTAMP(3);

UPDATE "WingslabDriverSession"
SET "absoluteExpiresAt" = "createdAt" + INTERVAL '90 days',
    "idleExpiresAt" = LEAST("expiresAt", "createdAt" + INTERVAL '30 days');

CREATE INDEX "WingslabDriverSession_absoluteExpiresAt_idx" ON "WingslabDriverSession"("absoluteExpiresAt");
CREATE INDEX "WingslabDriverSession_idleExpiresAt_idx" ON "WingslabDriverSession"("idleExpiresAt");
