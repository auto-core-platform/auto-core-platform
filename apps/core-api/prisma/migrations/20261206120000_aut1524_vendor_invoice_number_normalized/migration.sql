-- AlterTable
ALTER TABLE "purchase_invoices" ADD COLUMN "vendor_invoice_number_normalized" TEXT;

-- Backfill: lower case, no whitespace (same rule as normalizeVendorInvoiceNumber)
UPDATE "purchase_invoices"
SET "vendor_invoice_number_normalized" = lower(regexp_replace("vendor_invoice_number", '\s', '', 'g'));

-- CreateIndex
CREATE INDEX "purchase_invoices_tenant_id_vendor_id_vendor_invoice_number_normalized_idx" ON "purchase_invoices"("tenant_id", "vendor_id", "vendor_invoice_number_normalized");
