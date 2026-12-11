-- Preparation only. This migration does not enforce sessions or revoke legacy
-- credentials; deploy enforcement only after all consumers are coordinated.
CREATE TABLE "AccountSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountSession_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "RefreshToken" ADD COLUMN "sessionId" TEXT;

CREATE INDEX "AccountSession_userId_idx" ON "AccountSession"("userId");
CREATE INDEX "AccountSession_expiresAt_idx" ON "AccountSession"("expiresAt");
CREATE INDEX "RefreshToken_sessionId_idx" ON "RefreshToken"("sessionId");

ALTER TABLE "AccountSession" ADD CONSTRAINT "AccountSession_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "AccountSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
