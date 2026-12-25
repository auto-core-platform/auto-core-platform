-- AUT-4296: an e-invoice document belongs to an invoice or to a credit note.
-- AlterTable
ALTER TABLE "e_invoice_documents" ADD COLUMN     "credit_note_id" TEXT,
ALTER COLUMN "invoice_id" DROP NOT NULL;

-- Exactly one parent.
ALTER TABLE "e_invoice_documents" ADD CONSTRAINT "e_invoice_documents_one_parent_check" CHECK (num_nonnulls("invoice_id", "credit_note_id") = 1);

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_documents_tenant_id_credit_note_id_key" ON "e_invoice_documents"("tenant_id", "credit_note_id");

-- AddForeignKey
ALTER TABLE "e_invoice_documents" ADD CONSTRAINT "e_invoice_documents_tenant_id_credit_note_id_fkey" FOREIGN KEY ("tenant_id", "credit_note_id") REFERENCES "credit_notes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
