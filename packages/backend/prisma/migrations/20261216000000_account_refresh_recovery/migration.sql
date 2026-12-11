-- Optional recovery metadata on a consumed credential. No bearer secrets are stored.
ALTER TABLE "RefreshToken"
  ADD COLUMN "recoveryOperationHash" TEXT,
  ADD COLUMN "recoveryKeyVersion" TEXT,
  ADD COLUMN "recoveryExpiresAt" TIMESTAMP(3);
