-- PostgreSQL 16 supplies gen_random_uuid() without an extension. The volatile
-- default assigns a distinct version to every existing row as well as inserts.
ALTER TABLE "QrDeliveryClaim"
  ADD COLUMN "claimVersion" UUID NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX "QrDeliveryClaim_claimVersion_key" ON "QrDeliveryClaim"("claimVersion");

-- Ignore caller-supplied versions: even a writer outside the claim service may
-- not reuse a previous identity when it creates a replacement assignment.
CREATE FUNCTION "assign_qr_claim_version"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."claimVersion" := gen_random_uuid();
  RETURN NEW;
END;
$$;

CREATE TRIGGER "QrDeliveryClaim_assign_version"
BEFORE INSERT ON "QrDeliveryClaim"
FOR EACH ROW EXECUTE FUNCTION "assign_qr_claim_version"();

-- An assignment is replaced by deleting and inserting, never by rewriting its
-- identity. The existing idempotent claim upsert assigns driverId to itself.
CREATE FUNCTION "prevent_qr_claim_identity_update"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."claimVersion" IS DISTINCT FROM OLD."claimVersion"
     OR NEW."orderId" IS DISTINCT FROM OLD."orderId"
     OR NEW."driverId" IS DISTINCT FROM OLD."driverId" THEN
    RAISE EXCEPTION 'QR claim identity is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "QrDeliveryClaim_identity_immutable"
BEFORE UPDATE OF "claimVersion", "orderId", "driverId" ON "QrDeliveryClaim"
FOR EACH ROW EXECUTE FUNCTION "prevent_qr_claim_identity_update"();
