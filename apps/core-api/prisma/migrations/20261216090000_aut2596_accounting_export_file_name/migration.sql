-- AUT-2596: expand-only; readable file name and running number per legal entity for new export runs.
-- Existing runs keep NULL and their legacy file name.

ALTER TABLE "accounting_exports" ADD COLUMN "file_name" TEXT;
ALTER TABLE "accounting_exports" ADD COLUMN "file_sequence" INTEGER;

CREATE UNIQUE INDEX "accounting_exports_tenant_id_legal_entity_id_file_sequence_key"
  ON "accounting_exports" ("tenant_id", "legal_entity_id", "file_sequence");
