-- AlterTable
ALTER TABLE "purchase_invoices" ADD COLUMN "reverses_invoice_id" TEXT;

-- CreateIndex
CREATE INDEX "purchase_invoices_tenant_id_reverses_invoice_id_idx" ON "purchase_invoices"("tenant_id", "reverses_invoice_id");

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_reverses_invoice_id_fkey" FOREIGN KEY ("reverses_invoice_id") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
