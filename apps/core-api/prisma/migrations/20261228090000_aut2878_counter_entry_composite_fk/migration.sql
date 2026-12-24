-- AUT-2878: the counter-entry link is tenant-scoped (composite FK on (tenant_id, id)).
ALTER TABLE "purchase_invoices" DROP CONSTRAINT "purchase_invoices_reverses_invoice_id_fkey";

ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_tenant_id_reverses_invoice_id_fkey" FOREIGN KEY ("tenant_id", "reverses_invoice_id") REFERENCES "purchase_invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
