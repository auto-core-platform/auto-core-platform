-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "signature_requests_tenant_id_workshop_order_id_idx" ON "signature_requests"("tenant_id", "workshop_order_id");
