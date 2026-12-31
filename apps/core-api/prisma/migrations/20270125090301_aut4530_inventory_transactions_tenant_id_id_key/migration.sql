-- AUT-4530: target of the tenant-scoped foreign key of the delivery bookings. CONCURRENTLY keeps writes running while it
-- builds, so this file holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE UNIQUE INDEX CONCURRENTLY "inventory_transactions_tenant_id_id_key" ON "inventory_transactions"("tenant_id", "id");
