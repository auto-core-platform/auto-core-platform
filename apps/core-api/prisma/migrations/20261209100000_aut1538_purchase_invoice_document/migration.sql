-- AUT-1538: original supplier document on incoming bills (nullable, additive).
ALTER TABLE "purchase_invoices"
  ADD COLUMN "document_storage_bucket" TEXT,
  ADD COLUMN "document_storage_key" TEXT,
  ADD COLUMN "document_sha256" TEXT,
  ADD COLUMN "document_filename" TEXT,
  ADD COLUMN "document_content_type" TEXT,
  ADD COLUMN "document_size_bytes" INTEGER,
  ADD COLUMN "document_uploaded_at" TIMESTAMP(3);
