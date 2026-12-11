-- Cards removed from the customer's saved-card list. The vault lives at the
-- payment provider; a row here means WingsLab hides the card and refuses to use
-- it, whether or not the provider confirmed deletion.
BEGIN;

CREATE TABLE IF NOT EXISTS "RemovedSavedCard" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "providerDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RemovedSavedCard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RemovedSavedCard_customerId_cardId_key"
    ON "RemovedSavedCard"("customerId", "cardId");
CREATE INDEX IF NOT EXISTS "RemovedSavedCard_customerId_idx"
    ON "RemovedSavedCard"("customerId");

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wingslab_local') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON "RemovedSavedCard" TO wingslab_local;
    END IF;
END
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'RemovedSavedCard_customerId_fkey'
    ) THEN
        ALTER TABLE "RemovedSavedCard"
            ADD CONSTRAINT "RemovedSavedCard_customerId_fkey"
            FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END
$$;

COMMIT;
