-- AUT-3640: folded make/model, plate and VIN keys for vehicle search, and every dash counts as a plate separator.
-- Expand-only: three nullable columns, one trigger, two indexes. Folding is acp_search_fold() (AUT-1250), the SQL
-- twin of foldSearchText(); the separator class is the one of normalizePlate() in vehicle-plate.util.ts.
ALTER TABLE "vehicles" ADD COLUMN "search_key" TEXT;
ALTER TABLE "vehicles" ADD COLUMN "plate_search_key" TEXT;
-- Upper-cased VIN without separators: a LIKE on it costs a fraction of an ILIKE on "vin".
ALTER TABLE "vehicles" ADD COLUMN "vin_search_key" TEXT;

CREATE OR REPLACE FUNCTION public.vehicles_search_columns_sync() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_key := public.acp_search_fold(concat_ws(' ', NEW.make, NEW.model));
  NEW.plate_search_key := NULLIF(public.acp_search_fold(regexp_replace(
    NEW.plate, '[ \t\n\r\f\v\u00a0\ufeff.\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d-]+', '', 'g')), '');
  NEW.vin_search_key := NULLIF(upper(regexp_replace(
    NEW.vin, '[ \t\n\r\f\v\u00a0\ufeff.\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d-]+', '', 'g')), '');
  RETURN NEW;
END
$$;

-- Trigger first, backfill second: rows written while the backfill runs are already covered.
CREATE TRIGGER vehicles_search_columns_sync
  BEFORE INSERT OR UPDATE OF make, model, plate, vin ON "vehicles"
  FOR EACH ROW EXECUTE FUNCTION public.vehicles_search_columns_sync();

-- Backfill in keyset batches of 5000 rows; `SET make = make` runs the trigger.
DO $$
DECLARE
  last_id text := '';
  next_id text;
BEGIN
  LOOP
    SELECT max(b.id) INTO next_id FROM (SELECT id FROM "vehicles" WHERE id > last_id ORDER BY id LIMIT 5000) b;
    EXIT WHEN next_id IS NULL;
    UPDATE "vehicles" SET "make" = "make" WHERE id > last_id AND id <= next_id;
    last_id := next_id;
  END LOOP;
END
$$;

-- Plates stored with a dash copied from an e-mail ("B–12345") lose it in the normalised column too.
UPDATE "vehicles"
SET "plate_normalized" = NULLIF(UPPER(REGEXP_REPLACE("plate", '[ \t\n\r\f\v\u00a0\ufeff.\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d-]+', '', 'g')), '')
WHERE "plate" ~ '[\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d]';

-- Online booking compares its own column with the one above, so it must lose the same separators.
UPDATE "workshop_booking_requests"
SET "plate_normalized" = UPPER(REGEXP_REPLACE("plate_normalized", '[ \t\n\r\f\v\u00a0\ufeff.\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d-]+', '', 'g'))
WHERE "plate_normalized" ~ '[.\u00ad\u2010-\u2015\u2212\ufe58\ufe63\uff0d]';

CREATE INDEX "vehicles_search_key_trgm_idx" ON "vehicles" USING GIN ("search_key" gin_trgm_ops);
CREATE INDEX "vehicles_plate_search_key_trgm_idx" ON "vehicles" USING GIN ("plate_search_key" gin_trgm_ops);
