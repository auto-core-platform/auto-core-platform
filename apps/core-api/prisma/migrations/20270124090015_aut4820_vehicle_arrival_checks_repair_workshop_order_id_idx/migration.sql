-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "vehicle_arrival_checks_tenant_id_repair_workshop_order_id_idx" ON "vehicle_arrival_checks"("tenant_id", "repair_workshop_order_id");
