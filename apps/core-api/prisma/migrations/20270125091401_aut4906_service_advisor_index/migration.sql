-- AUT-4906: index of the foreign key to the service adviser. CONCURRENTLY keeps writes running while it builds, so
-- this file holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "workshop_orders_tenant_id_service_advisor_id_idx" ON "workshop_orders"("tenant_id", "service_advisor_id");
