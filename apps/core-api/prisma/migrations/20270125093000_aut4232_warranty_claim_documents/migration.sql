-- AUT-4232: files of a warranty claim (photos copied from the order, uploaded PDFs and pictures).
-- Expand-only: one new table, no data change.
CREATE TABLE "warranty_claim_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "warranty_claim_id" TEXT NOT NULL,
    "source_media_id" TEXT,
    "file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "uploaded_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warranty_claim_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "warranty_claim_documents_claim_source_key"
    ON "warranty_claim_documents"("tenant_id", "warranty_claim_id", "source_media_id");
CREATE INDEX "warranty_claim_documents_tenant_id_idx" ON "warranty_claim_documents"("tenant_id");
CREATE INDEX "warranty_claim_documents_uploaded_by_user_id_idx" ON "warranty_claim_documents"("uploaded_by_user_id");

ALTER TABLE "warranty_claim_documents" ADD CONSTRAINT "warranty_claim_documents_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "warranty_claim_documents" ADD CONSTRAINT "warranty_claim_documents_tenant_id_warranty_claim_id_fkey"
    FOREIGN KEY ("tenant_id", "warranty_claim_id") REFERENCES "warranty_claims"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "warranty_claim_documents" ADD CONSTRAINT "warranty_claim_documents_uploaded_by_user_id_fkey"
    FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
