-- AUT-4829: index of the foreign key to the credited invoice. CONCURRENTLY keeps writes running while it builds, so
-- this file holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "invoices_tenant_id_discount_source_invoice_id_idx" ON "invoices"("tenant_id", "discount_source_invoice_id");
