-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "registration_document_intakes_applied_vehicle_id_tenant_id_idx" ON "registration_document_intakes"("applied_vehicle_id", "tenant_id");
