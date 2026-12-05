-- AUT-1152 (ADR-0042 section 1): the MCP write pipeline gains an API key principal.
-- A receipt belongs to exactly one principal: a user (on_behalf_of_user_id) or an API key (api_key_id).
ALTER TABLE "mcp_write_command_receipts" ALTER COLUMN "on_behalf_of_user_id" DROP NOT NULL;
ALTER TABLE "mcp_write_command_receipts" ADD COLUMN "api_key_id" TEXT;
ALTER TABLE "mcp_write_command_receipts"
  ADD CONSTRAINT "mcp_write_command_receipts_one_principal_check"
  CHECK (("on_behalf_of_user_id" IS NULL) <> ("api_key_id" IS NULL));
CREATE INDEX "mcp_write_command_receipts_tenant_id_api_key_id_idx"
  ON "mcp_write_command_receipts"("tenant_id", "api_key_id");

-- Proposals created through a public API key carry the key and the site named in the request body.
ALTER TABLE "agent_proposals" ADD COLUMN "api_key_id" TEXT;
ALTER TABLE "agent_proposals" ADD COLUMN "site_id" TEXT;
CREATE INDEX "agent_proposals_tenant_id_api_key_id_site_id_status_idx"
  ON "agent_proposals"("tenant_id", "api_key_id", "site_id", "status");
