-- The restaurant row lock serializes all writers, including administrative and
-- direct SQL updates. Trigger writes commit or roll back with the state change.
CREATE TABLE "RestaurantOperationalInterval" (
    "id" BIGSERIAL PRIMARY KEY,
    "restaurantId" TEXT NOT NULL REFERENCES "Restaurant"("id") ON DELETE CASCADE,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "status" "RestaurantStatus" NOT NULL,
    "isAcceptingOrders" BOOLEAN NOT NULL,
    "isPaused" BOOLEAN NOT NULL,
    CONSTRAINT "RestaurantOperationalInterval_bounds" CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt")
);
CREATE INDEX "RestaurantOperationalInterval_restaurantId_startedAt_idx"
    ON "RestaurantOperationalInterval"("restaurantId", "startedAt");
CREATE UNIQUE INDEX "RestaurantOperationalInterval_one_current"
    ON "RestaurantOperationalInterval"("restaurantId") WHERE "endedAt" IS NULL;

CREATE FUNCTION record_restaurant_operational_interval() RETURNS trigger AS $$
DECLARE
    changed_at TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
    IF TG_OP = 'UPDATE' AND
       ROW(OLD."status", OLD."isAcceptingOrders", OLD."isPaused") IS NOT DISTINCT FROM
       ROW(NEW."status", NEW."isAcceptingOrders", NEW."isPaused") THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        UPDATE "RestaurantOperationalInterval"
        SET "endedAt" = changed_at
        WHERE "restaurantId" = NEW."id" AND "endedAt" IS NULL;
    END IF;
    INSERT INTO "RestaurantOperationalInterval"
      ("restaurantId", "startedAt", "status", "isAcceptingOrders", "isPaused")
    VALUES (NEW."id", changed_at, NEW."status", NEW."isAcceptingOrders", NEW."isPaused");
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER restaurant_operational_interval_trigger
AFTER INSERT OR UPDATE OF "status", "isAcceptingOrders", "isPaused" ON "Restaurant"
FOR EACH ROW EXECUTE FUNCTION record_restaurant_operational_interval();

-- Existing history is unknown; the first observation starts only now.
INSERT INTO "RestaurantOperationalInterval"
  ("restaurantId", "startedAt", "status", "isAcceptingOrders", "isPaused")
SELECT "id", clock_timestamp() AT TIME ZONE 'UTC', "status", "isAcceptingOrders", "isPaused"
FROM "Restaurant";
