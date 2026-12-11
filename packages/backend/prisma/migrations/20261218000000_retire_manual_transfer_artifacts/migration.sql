-- Preserve removed transfer/manual-payment metadata before dropping active
-- fields. No historical order is reclassified and no Cloudinary object is
-- accessed or deleted by this migration.
BEGIN;

CREATE TABLE IF NOT EXISTS "RetiredPaymentDataArchive" (
    "id" TEXT NOT NULL,
    "sourceTable" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "archivedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RetiredPaymentDataArchive_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RetiredPaymentDataArchive_sourceTable_sourceId_key"
    ON "RetiredPaymentDataArchive"("sourceTable", "sourceId");
REVOKE ALL ON TABLE "RetiredPaymentDataArchive" FROM PUBLIC;
COMMENT ON TABLE "RetiredPaymentDataArchive" IS
    'Read-restricted snapshot of retired manual-transfer configuration/proof metadata; not exposed by application APIs.';

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'Order:' || "id", 'Order', "id",
       jsonb_build_object('paymentProofUrl', "paymentProofUrl", 'paymentMethod', "paymentMethod"::text)
FROM "Order"
WHERE "paymentProofUrl" IS NOT NULL
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'CustomerBillingSettlement:' || "id", 'CustomerBillingSettlement', "id",
       jsonb_build_object('paymentProofUrl', "paymentProofUrl")
FROM "CustomerBillingSettlement"
WHERE "paymentProofUrl" IS NOT NULL
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'RestaurantBillingSettlement:' || "id", 'RestaurantBillingSettlement', "id",
       jsonb_build_object('paymentProofUrl', "paymentProofUrl")
FROM "RestaurantBillingSettlement"
WHERE "paymentProofUrl" IS NOT NULL
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'DriverBillingSettlement:' || "id", 'DriverBillingSettlement', "id",
       jsonb_build_object('paymentProofUrl', "paymentProofUrl")
FROM "DriverBillingSettlement"
WHERE "paymentProofUrl" IS NOT NULL
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'Restaurant:' || "id", 'Restaurant', "id",
       jsonb_strip_nulls(jsonb_build_object(
         'transferBankName', "transferBankName",
         'transferAccountNumber', "transferAccountNumber",
         'transferBeneficiaryName', "transferBeneficiaryName"
       ))
FROM "Restaurant"
WHERE "transferBankName" IS NOT NULL
   OR "transferAccountNumber" IS NOT NULL
   OR "transferBeneficiaryName" IS NOT NULL
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'Driver:' || "id", 'Driver', "id", jsonb_build_object('bankAccount', "bankAccount")
FROM "Driver"
WHERE "bankAccount" IS NOT NULL
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

INSERT INTO "RetiredPaymentDataArchive" ("id", "sourceTable", "sourceId", "payload")
SELECT 'FeaturedPurchase:' || "id", 'FeaturedPurchase', "id", to_jsonb(fp)
FROM "FeaturedPurchase" fp
ON CONFLICT ("sourceTable", "sourceId") DO NOTHING;

ALTER TABLE "Order" DROP COLUMN IF EXISTS "paymentProofUrl";
-- Preserve every historical value exactly while removing the retired enum from
-- the active schema. The API contract validates new values independently.
ALTER TABLE "Order"
    ALTER COLUMN "paymentMethod" TYPE TEXT USING "paymentMethod"::text;
DROP TYPE IF EXISTS "PaymentMethod";
ALTER TABLE "CustomerBillingSettlement" DROP COLUMN IF EXISTS "paymentProofUrl";
ALTER TABLE "RestaurantBillingSettlement" DROP COLUMN IF EXISTS "paymentProofUrl";
ALTER TABLE "DriverBillingSettlement" DROP COLUMN IF EXISTS "paymentProofUrl";
ALTER TABLE "Restaurant"
    DROP COLUMN IF EXISTS "transferBankName",
    DROP COLUMN IF EXISTS "transferAccountNumber",
    DROP COLUMN IF EXISTS "transferBeneficiaryName";
ALTER TABLE "Driver" DROP COLUMN IF EXISTS "bankAccount";
DROP TABLE IF EXISTS "FeaturedPurchase";
DROP TYPE IF EXISTS "FeaturedPurchaseStatus";

COMMIT;
