-- AUT-962: additive B-tree index for the ADR-0035 tyre set cursor sort (updatedAt, id) per site.

CREATE INDEX IF NOT EXISTS "tyre_sets_tenant_id_site_id_updatedAt_id_idx"
  ON "tyre_sets" ("tenant_id", "site_id", "updatedAt", "id");
