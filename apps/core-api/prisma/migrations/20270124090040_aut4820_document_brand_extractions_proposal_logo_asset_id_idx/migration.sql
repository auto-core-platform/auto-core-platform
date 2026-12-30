-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "document_brand_extractions_tenant_id_proposal_logo_asset_id_idx" ON "document_brand_extractions"("tenant_id", "proposal_logo_asset_id");
