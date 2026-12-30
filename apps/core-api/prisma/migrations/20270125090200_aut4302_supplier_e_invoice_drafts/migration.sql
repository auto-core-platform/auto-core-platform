-- AUT-4302: a received supplier e-invoice becomes a draft supplier bill, or is attached to an existing one.
-- Expand-only: nullable or defaulted columns. No backfill. No unique index, because a cancelled bill and
-- its successor can share one receipt.

-- AlterTable
ALTER TABLE "purchase_invoice_lines" ADD COLUMN     "assignment_open" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "e_invoice_line_no" INTEGER;

-- AlterTable
ALTER TABLE "purchase_invoices" ADD COLUMN     "supplier_e_invoice_receipt_id" TEXT,
ADD COLUMN     "total_difference_reason" VARCHAR(500);

-- AlterTable
ALTER TABLE "supplier_e_invoice_receipts" ADD COLUMN     "content" JSONB,
ADD COLUMN     "last_check_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "purchase_invoices_tenant_id_supplier_e_invoice_receipt_id_idx" ON "purchase_invoices"("tenant_id", "supplier_e_invoice_receipt_id");

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_tenant_id_supplier_e_invoice_receipt_id_fkey" FOREIGN KEY ("tenant_id", "supplier_e_invoice_receipt_id") REFERENCES "supplier_e_invoice_receipts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
