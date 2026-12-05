-- AUT-1139: Einlagerungsschein receipt + Fach at event time (additive, nullable, no backfill)
ALTER TABLE "tyre_set_events"
  ADD COLUMN "bin_label" TEXT,
  ADD COLUMN "receipt_pdf_storage_bucket" TEXT,
  ADD COLUMN "receipt_pdf_storage_key" TEXT,
  ADD COLUMN "receipt_pdf_sha256" CHAR(64),
  ADD COLUMN "receipt_pdf_generated_at" TIMESTAMP(3),
  ADD COLUMN "receipt_legal_version" TEXT,
  ADD COLUMN "signed_by_name" TEXT,
  ADD COLUMN "signed_at" TIMESTAMP(3),
  ADD COLUMN "signature_storage_key" TEXT,
  ADD COLUMN "acknowledgement_version" TEXT,
  ADD COLUMN "acknowledgement_text" TEXT;
