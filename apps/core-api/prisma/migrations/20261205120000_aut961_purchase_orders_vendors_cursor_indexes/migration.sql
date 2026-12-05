-- AUT-961: additive B-tree indexes for the ADR-0035 purchase order and supplier cursor sorts.

CREATE INDEX IF NOT EXISTS "purchase_orders_tenant_id_site_id_createdAt_id_idx"
  ON "purchase_orders" ("tenant_id", "site_id", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "vendors_tenant_id_name_id_idx"
  ON "vendors" ("tenant_id", "name", "id");

CREATE INDEX IF NOT EXISTS "vendors_tenant_id_createdAt_id_idx"
  ON "vendors" ("tenant_id", "createdAt", "id");
