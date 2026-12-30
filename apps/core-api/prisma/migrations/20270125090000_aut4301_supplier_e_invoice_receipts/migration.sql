-- AUT-4301: received supplier e-invoices and their validator runs.
-- CreateEnum
CREATE TYPE "SupplierEInvoiceStatus" AS ENUM ('VALIDATION_PENDING', 'VALID', 'NEEDS_REVIEW', 'NO_E_INVOICE');

-- CreateTable
CREATE TABLE "supplier_e_invoice_receipts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'UPLOAD',
    "status" "SupplierEInvoiceStatus" NOT NULL DEFAULT 'VALIDATION_PENDING',
    "filename" TEXT NOT NULL,
    "media_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "storage_generation" TEXT NOT NULL,
    "xml_storage_bucket" TEXT,
    "xml_storage_key" TEXT,
    "xml_storage_generation" TEXT,
    "xml_sha256" TEXT,
    "xml_size_bytes" INTEGER,
    "syntax" TEXT,
    "profile_code" TEXT,
    "profile_version" TEXT,
    "invoice_number" TEXT,
    "invoice_number_normalized" TEXT,
    "issue_date" DATE,
    "type_code" TEXT,
    "currency" TEXT,
    "guideline_id" TEXT,
    "seller_name" TEXT,
    "seller_vat_id" TEXT,
    "seller_tax_number" TEXT,
    "buyer_name" TEXT,
    "buyer_vat_id" TEXT,
    "grand_total" DECIMAL(15,2),
    "findings" JSONB NOT NULL DEFAULT '[]',
    "conflicting_receipt_id" TEXT,
    "uploaded_by_user_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_e_invoice_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_e_invoice_validations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "receipt_id" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "profile_code" TEXT NOT NULL,
    "profile_version" TEXT NOT NULL,
    "tool_version" TEXT NOT NULL,
    "bundle_version" TEXT NOT NULL,
    "bundle_sha256" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "rule_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "report_sha256" TEXT NOT NULL,
    "checked_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_e_invoice_validations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_e_invoice_receipts_tenant_id_legal_entity_id_invoi_idx" ON "supplier_e_invoice_receipts"("tenant_id", "legal_entity_id", "invoice_number_normalized");

-- CreateIndex
CREATE INDEX "supplier_e_invoice_receipts_tenant_id_conflicting_receipt_i_idx" ON "supplier_e_invoice_receipts"("tenant_id", "conflicting_receipt_id");

-- CreateIndex
CREATE INDEX "supplier_e_invoice_receipts_uploaded_by_user_id_idx" ON "supplier_e_invoice_receipts"("uploaded_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_e_invoice_receipts_tenant_id_id_key" ON "supplier_e_invoice_receipts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_e_invoice_receipts_tenant_id_legal_entity_id_sha25_key" ON "supplier_e_invoice_receipts"("tenant_id", "legal_entity_id", "sha256");

-- CreateIndex
CREATE INDEX "supplier_e_invoice_validations_tenant_id_receipt_id_idx" ON "supplier_e_invoice_validations"("tenant_id", "receipt_id");

-- AddForeignKey
ALTER TABLE "supplier_e_invoice_receipts" ADD CONSTRAINT "supplier_e_invoice_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_e_invoice_receipts" ADD CONSTRAINT "supplier_e_invoice_receipts_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_e_invoice_receipts" ADD CONSTRAINT "supplier_e_invoice_receipts_tenant_id_conflicting_receipt__fkey" FOREIGN KEY ("tenant_id", "conflicting_receipt_id") REFERENCES "supplier_e_invoice_receipts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_e_invoice_receipts" ADD CONSTRAINT "supplier_e_invoice_receipts_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_e_invoice_validations" ADD CONSTRAINT "supplier_e_invoice_validations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_e_invoice_validations" ADD CONSTRAINT "supplier_e_invoice_validations_tenant_id_receipt_id_fkey" FOREIGN KEY ("tenant_id", "receipt_id") REFERENCES "supplier_e_invoice_receipts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
