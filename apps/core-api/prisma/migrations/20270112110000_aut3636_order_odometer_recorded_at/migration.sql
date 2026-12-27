-- AUT-3636: an order reading keeps the time it was taken; "updatedAt" moves on every later edit.
ALTER TABLE "workshop_orders" ADD COLUMN "odometer_recorded_at" TIMESTAMP(3);

-- Older rows: the signed Annahme with the same figure, else the creation of the order.
UPDATE "workshop_orders" o
SET "odometer_recorded_at" = COALESCE(
  (SELECT max(c."completed_at") FROM "workshop_check_ins" c
    WHERE c."tenant_id" = o."tenant_id" AND c."workshop_order_id" = o."id" AND c."odometer" = o."odometer"),
  o."createdAt"
)
WHERE o."odometer" IS NOT NULL;

CREATE FUNCTION workshop_orders_odometer_recorded_at() RETURNS trigger AS $$
BEGIN
  IF NEW."odometer" IS NULL THEN
    NEW."odometer_recorded_at" := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW."odometer_recorded_at" := COALESCE(NEW."odometer_recorded_at", now() AT TIME ZONE 'UTC');
  ELSIF NEW."odometer" IS DISTINCT FROM OLD."odometer" THEN
    NEW."odometer_recorded_at" := now() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER workshop_orders_odometer_recorded_at
BEFORE INSERT OR UPDATE OF "odometer" ON "workshop_orders"
FOR EACH ROW EXECUTE FUNCTION workshop_orders_odometer_recorded_at();
