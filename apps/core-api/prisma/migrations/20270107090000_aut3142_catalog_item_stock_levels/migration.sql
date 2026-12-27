-- AUT-3142: minimum stock and refill target per article and site.
CREATE TABLE "catalog_item_stock_levels" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "min_quantity" DECIMAL(10,3) NOT NULL,
    "refill_to" DECIMAL(10,3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalog_item_stock_levels_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "catalog_item_stock_levels_quantity_check"
        CHECK ("min_quantity" >= 0 AND ("refill_to" IS NULL OR "refill_to" >= "min_quantity"))
);

CREATE UNIQUE INDEX "catalog_item_stock_levels_tenant_id_site_id_catalog_item_id_key"
    ON "catalog_item_stock_levels"("tenant_id", "site_id", "catalog_item_id");
CREATE INDEX "catalog_item_stock_levels_tenant_id_catalog_item_id_idx"
    ON "catalog_item_stock_levels"("tenant_id", "catalog_item_id");

ALTER TABLE "catalog_item_stock_levels" ADD CONSTRAINT "catalog_item_stock_levels_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "catalog_item_stock_levels" ADD CONSTRAINT "catalog_item_stock_levels_tenant_id_site_id_fkey"
    FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalog_item_stock_levels" ADD CONSTRAINT "catalog_item_stock_levels_tenant_id_catalog_item_id_fkey"
    FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
