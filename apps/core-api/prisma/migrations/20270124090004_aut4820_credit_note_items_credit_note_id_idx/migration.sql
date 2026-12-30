-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "credit_note_items_credit_note_id_tenant_id_idx" ON "credit_note_items"("credit_note_id", "tenant_id");
