-- AUT-4775: a line given away on purpose, and the confirmed fitment of a catalog part.
-- free_of_charge: NULL = never marked, FALSE = mark removed (a price of 0 then counts as missing), TRUE = free.
ALTER TABLE "workshop_task_line_items"
  ADD COLUMN "free_of_charge" BOOLEAN,
  ADD COLUMN "fitment_confirmed_at" TIMESTAMP(3),
  ADD COLUMN "fitment_confirmed_by_user_id" TEXT;

ALTER TABLE "invoice_items"
  ADD COLUMN "is_free_of_charge" BOOLEAN NOT NULL DEFAULT false;

-- The mark and the check follow the line through every write path (saves, payer change, part replacement).
CREATE OR REPLACE FUNCTION "workshop_line_drop_stale_marks"() RETURNS trigger AS $$
BEGIN
  IF NEW."free_of_charge" IS TRUE
     AND (NEW."unit_price" <> 0 OR COALESCE(NEW."gross_unit_price", 0) <> 0) THEN
    NEW."free_of_charge" := FALSE;
  END IF;
  IF NEW."item_no" IS DISTINCT FROM OLD."item_no"
     OR NEW."catalog_item_id" IS DISTINCT FROM OLD."catalog_item_id"
     OR NEW."fitment_notes" IS DISTINCT FROM OLD."fitment_notes" THEN
    NEW."fitment_confirmed_at" := NULL;
    NEW."fitment_confirmed_by_user_id" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "workshop_line_drop_stale_marks"
  BEFORE UPDATE ON "workshop_task_line_items"
  FOR EACH ROW EXECUTE FUNCTION "workshop_line_drop_stale_marks"();
