-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "invoice_items_invoice_id_tenant_id_idx" ON "invoice_items"("invoice_id", "tenant_id");
