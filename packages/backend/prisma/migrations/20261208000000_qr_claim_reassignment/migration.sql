-- Preserve immutable order identity and server-controlled versions. A driver
-- change creates a new identity even when the assignment later returns to the
-- same driver; clients may never choose or restore a version.
CREATE OR REPLACE FUNCTION "prevent_qr_claim_identity_update"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."orderId" IS DISTINCT FROM OLD."orderId"
     OR NEW."claimVersion" IS DISTINCT FROM OLD."claimVersion" THEN
    RAISE EXCEPTION 'QR claim identity is immutable';
  END IF;
  IF NEW."driverId" IS DISTINCT FROM OLD."driverId" THEN
    NEW."claimVersion" := gen_random_uuid();
    NEW."claimedAt" := clock_timestamp();
  ELSIF NEW."claimedAt" IS DISTINCT FROM OLD."claimedAt" THEN
    RAISE EXCEPTION 'QR claim timestamp is immutable';
  END IF;
  RETURN NEW;
END;
$$;

-- Include claimedAt so standalone timestamp modifications cannot bypass the
-- same invariant. Idempotent upserts of driverId to itself remain allowed.
DROP TRIGGER "QrDeliveryClaim_identity_immutable" ON "QrDeliveryClaim";
CREATE TRIGGER "QrDeliveryClaim_identity_immutable"
BEFORE UPDATE OF "claimVersion", "orderId", "driverId", "claimedAt" ON "QrDeliveryClaim"
FOR EACH ROW EXECUTE FUNCTION "prevent_qr_claim_identity_update"();
