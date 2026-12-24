-- AUT-2978: bank credits filed under an open item of the previous system. Expand-only: one new table.
-- CreateTable
CREATE TABLE "bank_legacy_filings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "bank_transaction_id" TEXT NOT NULL,
    "legacy_document_id" UUID NOT NULL,
    "doc_no" TEXT NOT NULL,
    "reversed_at" TIMESTAMP(3),
    "export_batch_id" TEXT,
    "reversal_batch_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_legacy_filings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_legacy_filings_tenant_id_bank_transaction_id_idx" ON "bank_legacy_filings"("tenant_id", "bank_transaction_id");

-- CreateIndex
CREATE INDEX "bank_legacy_filings_tenant_id_legal_entity_id_export_batch__idx" ON "bank_legacy_filings"("tenant_id", "legal_entity_id", "export_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_legacy_filings_tenant_id_id_key" ON "bank_legacy_filings"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "bank_legacy_filings" ADD CONSTRAINT "bank_legacy_filings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_legacy_filings" ADD CONSTRAINT "bank_legacy_filings_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_legacy_filings" ADD CONSTRAINT "bank_legacy_filings_tenant_id_bank_transaction_id_fkey" FOREIGN KEY ("tenant_id", "bank_transaction_id") REFERENCES "bank_transactions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_legacy_filings" ADD CONSTRAINT "bank_legacy_filings_tenant_id_export_batch_id_fkey" FOREIGN KEY ("tenant_id", "export_batch_id") REFERENCES "bank_export_batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_legacy_filings" ADD CONSTRAINT "bank_legacy_filings_tenant_id_reversal_batch_id_fkey" FOREIGN KEY ("tenant_id", "reversal_batch_id") REFERENCES "bank_export_batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

