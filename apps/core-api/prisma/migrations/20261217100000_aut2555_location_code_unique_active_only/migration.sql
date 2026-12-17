-- AUT-2555: the code of a deleted storage location can be reused. Codes stay unique per tenant and
-- site (case-insensitive) among non-deleted locations only. The ledger references locations by id.
DROP INDEX IF EXISTS "storage_locations_tenant_id_site_id_code_key";
DROP INDEX IF EXISTS "storage_locations_tenant_id_site_id_code_ci_key";

CREATE UNIQUE INDEX "storage_locations_tenant_id_site_id_code_active_key"
  ON "storage_locations" ("tenant_id", "site_id", upper("code"))
  WHERE "deletedAt" IS NULL;

CREATE INDEX "storage_locations_tenant_id_site_id_code_idx"
  ON "storage_locations" ("tenant_id", "site_id", "code");
