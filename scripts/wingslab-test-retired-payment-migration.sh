#!/usr/bin/env bash
set -euo pipefail

# Exercises only the retirement migration against a private, disposable
# PostgreSQL instance with synthetic rows. It never reads WingsLab credentials
# or connects to the development database.
root="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/private/var/folders/bp/fw91jby178j6336lpfmmd84m0000gn/T/opencode}/wingslab-payment-migration.XXXXXXXX")"
container="wingslab-payment-migration-test-$$"
cleanup() {
  docker --context desktop-linux rm -fv "$container" >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker --context desktop-linux run --pull never -d --rm \
  --name "$container" \
  -e POSTGRES_USER=synthetic_test \
  -e POSTGRES_DB=synthetic_test \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  postgres:16 >/dev/null

for attempt in {1..60}; do
  if docker --context desktop-linux exec "$container" \
    pg_isready -h 127.0.0.1 -U synthetic_test -d synthetic_test >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" == 60 ]]; then
    echo "Disposable PostgreSQL did not become ready" >&2
    exit 1
  fi
  sleep 1
done

cat >"$scratch/fixture.sql" <<'SQL'
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'TRANSFER', 'CREDIT_CARD', 'DEBIT_CARD', 'DIGITAL_WALLET');
CREATE TYPE "FeaturedPurchaseStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

CREATE TABLE "Order" (
  "id" TEXT PRIMARY KEY,
  "paymentMethod" "PaymentMethod" NOT NULL,
  "paymentProofUrl" TEXT,
  "totalAmount" NUMERIC(12, 2) NOT NULL,
  "paymentStatus" TEXT NOT NULL
);
CREATE TABLE "CustomerBillingSettlement" (
  "id" TEXT PRIMARY KEY,
  "paymentProofUrl" TEXT,
  "amount" NUMERIC(12, 2) NOT NULL,
  "status" TEXT NOT NULL,
  "reference" TEXT NOT NULL
);
CREATE TABLE "RestaurantBillingSettlement" (
  "id" TEXT PRIMARY KEY,
  "paymentProofUrl" TEXT,
  "amount" NUMERIC(12, 2) NOT NULL,
  "status" TEXT NOT NULL,
  "reference" TEXT NOT NULL
);
CREATE TABLE "DriverBillingSettlement" (
  "id" TEXT PRIMARY KEY,
  "paymentProofUrl" TEXT,
  "amount" NUMERIC(12, 2) NOT NULL,
  "status" TEXT NOT NULL,
  "reference" TEXT NOT NULL
);
CREATE TABLE "Restaurant" (
  "id" TEXT PRIMARY KEY,
  "transferBankName" TEXT,
  "transferAccountNumber" TEXT,
  "transferBeneficiaryName" TEXT
);
CREATE TABLE "Driver" ("id" TEXT PRIMARY KEY, "bankAccount" TEXT);
CREATE TABLE "FeaturedPurchase" (
  "id" TEXT PRIMARY KEY,
  "restaurantId" TEXT NOT NULL,
  "daysRequested" INTEGER NOT NULL,
  "totalPrice" NUMERIC(12, 2) NOT NULL,
  "status" "FeaturedPurchaseStatus" NOT NULL,
  "paymentProof" TEXT,
  "adminNotes" TEXT,
  "startDate" TIMESTAMPTZ,
  "endDate" TIMESTAMPTZ,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL,
  "updatedAt" TIMESTAMPTZ NOT NULL
);

INSERT INTO "Order" VALUES
  ('order-transfer', 'TRANSFER', 'cloudinary://legacy/transfer', 123.45, 'PENDING'),
  ('order-card', 'CREDIT_CARD', 'cloudinary://legacy/card', 88.00, 'COMPLETED'),
  ('order-cash', 'CASH', NULL, 55.00, 'PENDING');
INSERT INTO "CustomerBillingSettlement" VALUES ('customer-settlement', 'proof://customer', 123.45, 'PENDING', 'C-1');
INSERT INTO "RestaurantBillingSettlement" VALUES ('restaurant-settlement', 'proof://restaurant', 72.50, 'IN_REVIEW', 'R-1');
INSERT INTO "DriverBillingSettlement" VALUES ('driver-settlement', 'proof://driver', 25.25, 'REJECTED', 'D-1');
INSERT INTO "Restaurant" VALUES ('restaurant', 'Synthetic Bank', '000000000000', 'Synthetic Beneficiary');
INSERT INTO "Driver" VALUES ('driver', '{"accountNumber":"synthetic-only"}');
INSERT INTO "FeaturedPurchase" VALUES
  ('featured-pending', 'restaurant', 3, 250.00, 'PENDING', 'proof://featured', 'synthetic note', NULL, NULL, NULL, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
  ('featured-approved', 'restaurant', 7, 500.00, 'APPROVED', NULL, NULL, '2026-01-02T00:00:00Z', '2026-01-09T00:00:00Z', 'synthetic-admin', '2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z');
SQL

docker --context desktop-linux exec -i "$container" \
  psql -v ON_ERROR_STOP=1 -U synthetic_test -d synthetic_test <"$scratch/fixture.sql"
docker --context desktop-linux exec -i "$container" \
  psql -v ON_ERROR_STOP=1 -U synthetic_test -d synthetic_test \
  <"$root/packages/backend/prisma/migrations/20261218000000_retire_manual_transfer_artifacts/migration.sql"

cat >"$scratch/assertions.sql" <<'SQL'
DO $$
DECLARE
  archive_count INTEGER;
  transfer_method TEXT;
  transfer_total NUMERIC;
  cash_total NUMERIC;
  customer_amount NUMERIC;
  restaurant_amount NUMERIC;
  driver_amount NUMERIC;
  featured_total NUMERIC;
BEGIN
  SELECT COUNT(*) INTO archive_count FROM "RetiredPaymentDataArchive";
  IF archive_count <> 9 THEN RAISE EXCEPTION 'Expected 9 archived rows, got %', archive_count; END IF;
  IF (SELECT COUNT(*) FROM "RetiredPaymentDataArchive" WHERE "sourceTable" = 'Order') <> 2 THEN
    RAISE EXCEPTION 'Order proof metadata was not fully archived';
  END IF;
  IF (SELECT COUNT(*) FROM "RetiredPaymentDataArchive" WHERE "sourceTable" = 'FeaturedPurchase') <> 2 THEN
    RAISE EXCEPTION 'FeaturedPurchase rows were not fully archived';
  END IF;
  IF EXISTS (SELECT 1 FROM "RetiredPaymentDataArchive" WHERE "payload" = '{}'::jsonb) THEN
    RAISE EXCEPTION 'An archive payload is empty';
  END IF;

  SELECT "paymentMethod", "totalAmount" INTO transfer_method, transfer_total
  FROM "Order" WHERE "id" = 'order-transfer';
  SELECT "totalAmount" INTO cash_total FROM "Order" WHERE "id" = 'order-cash';
  IF transfer_method <> 'TRANSFER' OR transfer_total <> 123.45 OR cash_total <> 55.00 THEN
    RAISE EXCEPTION 'Historical order methods or totals changed';
  END IF;
  SELECT "amount" INTO customer_amount FROM "CustomerBillingSettlement" WHERE "id" = 'customer-settlement';
  SELECT "amount" INTO restaurant_amount FROM "RestaurantBillingSettlement" WHERE "id" = 'restaurant-settlement';
  SELECT "amount" INTO driver_amount FROM "DriverBillingSettlement" WHERE "id" = 'driver-settlement';
  IF customer_amount <> 123.45 OR restaurant_amount <> 72.50 OR driver_amount <> 25.25 THEN
    RAISE EXCEPTION 'Historical settlement amounts changed';
  END IF;
  SELECT ("payload"->>'totalPrice')::numeric INTO featured_total
  FROM "RetiredPaymentDataArchive"
  WHERE "sourceTable" = 'FeaturedPurchase' AND "sourceId" = 'featured-pending';
  IF featured_total <> 250.00 THEN RAISE EXCEPTION 'FeaturedPurchase financial data was not preserved'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN (
    'paymentProofUrl', 'transferBankName', 'transferAccountNumber', 'transferBeneficiaryName', 'bankAccount'
  )) THEN RAISE EXCEPTION 'A retired column remains in the synthetic schema'; END IF;
  IF to_regclass('"FeaturedPurchase"') IS NOT NULL THEN RAISE EXCEPTION 'FeaturedPurchase table remains'; END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname IN ('PaymentMethod', 'FeaturedPurchaseStatus')) THEN
    RAISE EXCEPTION 'A retired payment enum remains';
  END IF;
END $$;
SQL

docker --context desktop-linux exec -i "$container" \
  psql -v ON_ERROR_STOP=1 -U synthetic_test -d synthetic_test <"$scratch/assertions.sql"
echo "Synthetic migration validation passed: archive rows and historical payment/financial values preserved."
