-- AUT-2779: supplier credit notes, offset against incoming bills. Expand-only.
CREATE TABLE "vendor_credit_notes" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "purchase_invoice_id" TEXT,
    "legal_entity_id" TEXT,
    "credit_number" TEXT NOT NULL,
    "credit_number_normalized" TEXT NOT NULL,
    "credit_date" DATE NOT NULL,
    "total_amount" DECIMAL(10,2) NOT NULL,
    "remaining_amount" DECIMAL(10,2) NOT NULL,
    "tax_rate" DECIMAL(5,2) NOT NULL,
    "tax_code" "PurchaseTaxCode" NOT NULL DEFAULT 'DOMESTIC',
    "export_tax_rate" DECIMAL(5,2),
    "document_storage_bucket" TEXT NOT NULL,
    "document_storage_key" TEXT NOT NULL,
    "document_sha256" TEXT NOT NULL,
    "document_filename" TEXT NOT NULL,
    "document_content_type" TEXT NOT NULL,
    "document_size_bytes" INTEGER NOT NULL,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "vendor_credit_notes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vendor_credit_notes_tenant_id_id_key" ON "vendor_credit_notes"("tenant_id", "id");
CREATE UNIQUE INDEX "vendor_credit_notes_tenant_id_vendor_id_credit_number_norma_key"
    ON "vendor_credit_notes"("tenant_id", "vendor_id", "credit_number_normalized");
CREATE INDEX "vendor_credit_notes_tenant_id_idx" ON "vendor_credit_notes"("tenant_id");
CREATE INDEX "vendor_credit_notes_tenant_id_credit_date_idx" ON "vendor_credit_notes"("tenant_id", "credit_date");

ALTER TABLE "purchase_invoice_payments" ADD COLUMN "vendor_credit_note_id" TEXT;
CREATE INDEX "purchase_invoice_payments_tenant_id_vendor_credit_note_id_idx"
    ON "purchase_invoice_payments"("tenant_id", "vendor_credit_note_id");

ALTER TABLE "vendor_credit_notes"
    ADD CONSTRAINT "vendor_credit_notes_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "vendor_credit_notes_tenant_id_vendor_id_fkey"
    FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "vendor_credit_notes_tenant_id_purchase_invoice_id_fkey"
    FOREIGN KEY ("tenant_id", "purchase_invoice_id") REFERENCES "purchase_invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "vendor_credit_notes_tenant_id_legal_entity_id_fkey"
    FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "vendor_credit_notes_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "purchase_invoice_payments"
    ADD CONSTRAINT "purchase_invoice_payments_tenant_id_vendor_credit_note_id_fkey"
    FOREIGN KEY ("tenant_id", "vendor_credit_note_id") REFERENCES "vendor_credit_notes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
