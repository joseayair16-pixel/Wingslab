-- NULL denotes an association created by a legacy server/client.
ALTER TABLE "PushSubscription" ADD COLUMN "bindingId" TEXT;
ALTER TABLE "FcmToken" ADD COLUMN "bindingId" TEXT;
