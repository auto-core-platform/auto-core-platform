-- AUT-4299: publication claim state and verified create-only archive artifacts.
-- AlterTable
ALTER TABLE "e_invoice_dispatches" ADD COLUMN     "error_code" TEXT,
ADD COLUMN     "lease_until" TIMESTAMP(3),
ADD COLUMN     "retry_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "e_invoice_artifacts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "object_key" TEXT NOT NULL,
    "object_generation" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "media_type" TEXT NOT NULL,
    "profile_code" TEXT NOT NULL,
    "profile_version" TEXT NOT NULL,
    "validation_id" TEXT NOT NULL,
    "validation_outcome" TEXT NOT NULL,
    "verified_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e_invoice_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_artifacts_tenant_id_document_id_kind_key" ON "e_invoice_artifacts"("tenant_id", "document_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_artifacts_tenant_id_bucket_object_key_object_gene_key" ON "e_invoice_artifacts"("tenant_id", "bucket", "object_key", "object_generation");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_validations_tenant_id_id_key" ON "e_invoice_validations"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "e_invoice_artifacts" ADD CONSTRAINT "e_invoice_artifacts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_artifacts" ADD CONSTRAINT "e_invoice_artifacts_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "e_invoice_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_artifacts" ADD CONSTRAINT "e_invoice_artifacts_tenant_id_validation_id_fkey" FOREIGN KEY ("tenant_id", "validation_id") REFERENCES "e_invoice_validations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
