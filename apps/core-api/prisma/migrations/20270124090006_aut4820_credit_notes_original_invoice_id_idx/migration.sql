-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "credit_notes_tenant_id_original_invoice_id_idx" ON "credit_notes"("tenant_id", "original_invoice_id");
