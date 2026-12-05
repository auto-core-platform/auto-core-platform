
-- CreateTable
CREATE TABLE "catalog_item_default_locations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "warehouse_root_id" TEXT,
    "catalog_item_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalog_item_default_locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "catalog_item_default_locations_tenant_id_catalog_item_id_idx" ON "catalog_item_default_locations"("tenant_id", "catalog_item_id");

-- CreateIndex
CREATE INDEX "catalog_item_default_locations_tenant_id_site_id_location_i_idx" ON "catalog_item_default_locations"("tenant_id", "site_id", "location_id");

-- CreateIndex
CREATE UNIQUE INDEX "catalog_item_default_locations_tenant_id_site_id_warehouse__key" ON "catalog_item_default_locations"("tenant_id", "site_id", "warehouse_root_id", "catalog_item_id");

-- AddForeignKey
ALTER TABLE "catalog_item_default_locations" ADD CONSTRAINT "catalog_item_default_locations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_item_default_locations" ADD CONSTRAINT "catalog_item_default_locations_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_item_default_locations" ADD CONSTRAINT "catalog_item_default_locations_tenant_id_site_id_warehouse_fkey" FOREIGN KEY ("tenant_id", "site_id", "warehouse_root_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_item_default_locations" ADD CONSTRAINT "catalog_item_default_locations_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog_item_default_locations" ADD CONSTRAINT "catalog_item_default_locations_tenant_id_site_id_location__fkey" FOREIGN KEY ("tenant_id", "site_id", "location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Site-wide default (no warehouse root): the composite unique index treats NULL roots as distinct.
CREATE UNIQUE INDEX "catalog_item_default_locations_site_wide_key" ON "catalog_item_default_locations"("tenant_id", "site_id", "catalog_item_id") WHERE "warehouse_root_id" IS NULL;
