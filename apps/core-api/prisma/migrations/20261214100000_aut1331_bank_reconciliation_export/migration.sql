-- AUT-1331 (ADR-0040): incremental bank reconciliation export batches per legal entity and follow-up handling.

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "bank_export_batch_id" TEXT,
ADD COLUMN     "bank_reversal_batch_id" TEXT,
ADD COLUMN     "bank_reversed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "bank_transactions" ADD COLUMN     "accounting_handled_at" TIMESTAMP(3),
ADD COLUMN     "accounting_handled_by" TEXT,
ADD COLUMN     "accounting_handled_note" TEXT;

-- CreateTable
CREATE TABLE "bank_export_batches" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "file_name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "allocation_count" INTEGER NOT NULL,
    "reversal_count" INTEGER NOT NULL,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_export_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_export_batches_tenant_id_legal_entity_id_createdAt_idx" ON "bank_export_batches"("tenant_id", "legal_entity_id", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "bank_export_batches_tenant_id_id_key" ON "bank_export_batches"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_export_batches_tenant_id_legal_entity_id_sequence_key" ON "bank_export_batches"("tenant_id", "legal_entity_id", "sequence");

-- CreateIndex
CREATE INDEX "payments_tenant_id_legal_entity_id_bank_export_batch_id_idx" ON "payments"("tenant_id", "legal_entity_id", "bank_export_batch_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_bank_export_batch_id_fkey" FOREIGN KEY ("tenant_id", "bank_export_batch_id") REFERENCES "bank_export_batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_bank_reversal_batch_id_fkey" FOREIGN KEY ("tenant_id", "bank_reversal_batch_id") REFERENCES "bank_export_batches"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_export_batches" ADD CONSTRAINT "bank_export_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_export_batches" ADD CONSTRAINT "bank_export_batches_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_export_batches" ADD CONSTRAINT "bank_export_batches_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

