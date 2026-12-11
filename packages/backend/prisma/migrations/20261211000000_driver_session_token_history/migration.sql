-- History is authorization for revocation only, never for renewal.
CREATE TABLE "WingslabDriverSessionToken" (
  "hash" TEXT PRIMARY KEY,
  "sessionId" TEXT NOT NULL REFERENCES "WingslabDriverSession"("id") ON DELETE CASCADE
);
CREATE INDEX "WingslabDriverSessionToken_sessionId_idx" ON "WingslabDriverSessionToken"("sessionId");
-- Preserve the currently valid token of sessions created by an older backend.
INSERT INTO "WingslabDriverSessionToken" ("hash", "sessionId")
SELECT "refreshHash", "id" FROM "WingslabDriverSession";
