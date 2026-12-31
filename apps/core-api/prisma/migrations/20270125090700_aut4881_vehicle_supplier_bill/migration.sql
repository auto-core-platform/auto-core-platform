-- AUT-4881: a line of a supplier bill can name the received car it bills. The ledger row of an accepted price
-- difference names the bill, which books the difference itself.

-- AlterTable
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "vehicle_purchase_id" TEXT,
ADD COLUMN "tax_check_required" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "vehicle_ledger_entries" ADD COLUMN "purchase_invoice_id" TEXT;

-- CreateIndex
CREATE INDEX "purchase_invoice_lines_tenant_id_vehicle_purchase_id_idx" ON "purchase_invoice_lines"("tenant_id", "vehicle_purchase_id");

-- CreateIndex
CREATE INDEX "vehicle_ledger_entries_tenant_id_purchase_invoice_id_idx" ON "vehicle_ledger_entries"("tenant_id", "purchase_invoice_id");

-- AddForeignKey
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_tenant_id_vehicle_purchase_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_ledger_entries" ADD CONSTRAINT "vehicle_ledger_entries_tenant_id_purchase_invoice_id_fkey" FOREIGN KEY ("tenant_id", "purchase_invoice_id") REFERENCES "purchase_invoices"("tenant_id", "id") ON DELETE SET NULL ("purchase_invoice_id") ON UPDATE CASCADE;
