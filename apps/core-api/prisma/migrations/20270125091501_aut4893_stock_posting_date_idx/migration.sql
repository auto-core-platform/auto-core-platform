-- AUT-4893: bookings of a period are searched by posting date. CONCURRENTLY keeps writes running while it builds, so this
-- file holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "inventory_transactions_tenant_id_posting_date_idx" ON "inventory_transactions"("tenant_id", "posting_date");
