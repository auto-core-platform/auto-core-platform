-- AUT-1448: exact EAN and separator-insensitive OEM lookup for the parts search.
-- oem_normalized mirrors oem_numbers (upper case, letters and digits only) and is kept in sync by a trigger,
-- so every write path (API, import, seed) stays consistent without application code.
ALTER TABLE "catalog_items" ADD COLUMN "oem_normalized" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE OR REPLACE FUNCTION catalog_items_set_oem_normalized() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."oem_numbers" IS NULL OR jsonb_typeof(NEW."oem_numbers") <> 'array' THEN
    NEW."oem_normalized" := ARRAY[]::TEXT[];
  ELSE
    SELECT COALESCE(array_agg(DISTINCT n), ARRAY[]::TEXT[]) INTO NEW."oem_normalized"
    FROM (
      SELECT regexp_replace(upper(e), '[^A-Z0-9]', '', 'g') AS n
      FROM jsonb_array_elements_text(NEW."oem_numbers") AS e
    ) AS normalized
    WHERE n <> '';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_items_oem_normalized_trg
  BEFORE INSERT OR UPDATE OF "oem_numbers" ON "catalog_items"
  FOR EACH ROW EXECUTE FUNCTION catalog_items_set_oem_normalized();

-- Backfill through the trigger.
UPDATE "catalog_items" SET "oem_numbers" = "oem_numbers" WHERE "oem_numbers" IS NOT NULL;

CREATE INDEX "catalog_items_tenant_ean_idx" ON "catalog_items"("tenant_id", "ean");
CREATE INDEX "catalog_items_oem_normalized_idx" ON "catalog_items" USING GIN ("oem_normalized");
