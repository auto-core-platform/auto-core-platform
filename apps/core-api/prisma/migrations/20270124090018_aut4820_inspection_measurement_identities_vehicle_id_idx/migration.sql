-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "inspection_measurement_identities_tenant_id_vehicle_id_idx" ON "inspection_measurement_identities"("tenant_id", "vehicle_id");
