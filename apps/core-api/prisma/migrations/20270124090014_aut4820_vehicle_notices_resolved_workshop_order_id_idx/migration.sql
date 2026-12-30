-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "vehicle_notices_tenant_id_resolved_workshop_order_id_idx" ON "vehicle_notices"("tenant_id", "resolved_workshop_order_id");
