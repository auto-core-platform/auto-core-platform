-- AUT-2876: documents the export profile cannot book are left out of the file and recorded with the run.
-- Expand-only: one nullable column.
ALTER TABLE "accounting_exports" ADD COLUMN "left_out" JSONB;
