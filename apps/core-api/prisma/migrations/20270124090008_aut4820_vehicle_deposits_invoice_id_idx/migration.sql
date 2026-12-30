-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "vehicle_deposits_tenant_id_invoice_id_idx" ON "vehicle_deposits"("tenant_id", "invoice_id");
