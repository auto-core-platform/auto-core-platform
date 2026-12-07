-- AUT-963: additive partial B-tree index for the ADR-0035 Gewährleistung-due cursor sort
-- (gewaehrleistung_ends_on, id) per site. Only consumer sales that were invoiced are listed.

CREATE INDEX IF NOT EXISTS "vehicle_sales_tenant_id_site_id_gewaehrleistung_ends_on_id_idx"
  ON "vehicle_sales" ("tenant_id", "site_id", "gewaehrleistung_ends_on", "id")
  WHERE "status" = 'INVOICED' AND "buyer_is_consumer" = true AND "gewaehrleistung_ends_on" IS NOT NULL;
