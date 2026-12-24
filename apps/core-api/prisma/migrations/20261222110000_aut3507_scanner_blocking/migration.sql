-- AUT-3507: block a used scanner installation instead of deleting it (user links already have is_active).
ALTER TABLE "scanner_installations" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

-- "Was this entry ever used?" lookups.
CREATE INDEX "scanner_request_logs_tenant_id_scanner_installation_id_idx" ON "scanner_request_logs"("tenant_id", "scanner_installation_id");
CREATE INDEX "scanner_request_logs_tenant_id_user_link_id_idx" ON "scanner_request_logs"("tenant_id", "user_link_id");
