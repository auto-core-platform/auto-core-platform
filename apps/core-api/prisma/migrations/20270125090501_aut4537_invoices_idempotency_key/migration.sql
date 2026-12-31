-- AUT-4537: the same Idempotency-Key never issues a second invoice. CONCURRENTLY keeps writes running while it builds, so
-- this file holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE UNIQUE INDEX CONCURRENTLY "invoices_tenant_id_idempotency_key_key" ON "invoices"("tenant_id", "idempotency_key");
