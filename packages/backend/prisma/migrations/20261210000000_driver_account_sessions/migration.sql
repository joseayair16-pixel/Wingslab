-- Dedicated to the WingsLab driver-account scope. No customer refresh tokens.
CREATE TABLE "WingslabDriverSession" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "refreshHash" TEXT NOT NULL UNIQUE,
  "credentialHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WingslabDriverSession_userId_idx" ON "WingslabDriverSession"("userId");
CREATE INDEX "WingslabDriverSession_expiresAt_idx" ON "WingslabDriverSession"("expiresAt");
