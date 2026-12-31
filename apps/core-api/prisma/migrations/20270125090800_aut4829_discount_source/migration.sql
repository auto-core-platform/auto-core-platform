-- AUT-4829: the credited invoice whose document discount a new draft took over.
ALTER TABLE "invoices" ADD COLUMN "discount_source_invoice_id" TEXT;

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_discount_source_invoice_id_fkey" FOREIGN KEY ("tenant_id", "discount_source_invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
