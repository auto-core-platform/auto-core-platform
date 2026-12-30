-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "tyre_set_preparations_tenant_id_workshop_order_id_idx" ON "tyre_set_preparations"("tenant_id", "workshop_order_id");
