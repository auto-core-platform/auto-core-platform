-- CreateTable
CREATE TABLE "sales_order_item_picks" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "sales_order_item_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "source_location_id" TEXT NOT NULL,
    "pick_location_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "released_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "consumed_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_order_item_picks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sales_order_item_picks_tenant_id_idx" ON "sales_order_item_picks"("tenant_id");

-- CreateIndex
CREATE INDEX "sales_order_item_picks_sales_order_item_id_idx" ON "sales_order_item_picks"("sales_order_item_id");

-- CreateIndex
CREATE INDEX "sales_order_item_picks_tenant_id_pick_location_id_catalog_i_idx" ON "sales_order_item_picks"("tenant_id", "pick_location_id", "catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_items_tenant_id_id_key" ON "sales_order_items"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_tenant_id_sales_order_item_id_fkey" FOREIGN KEY ("tenant_id", "sales_order_item_id") REFERENCES "sales_order_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_tenant_id_site_id_source_location_i_fkey" FOREIGN KEY ("tenant_id", "site_id", "source_location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_tenant_id_site_id_pick_location_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "pick_location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Counters stay within the picked quantity; the open quantity is reserved on the pick location.
ALTER TABLE "sales_order_item_picks" ADD CONSTRAINT "sales_order_item_picks_quantities_check" CHECK (
    "quantity" > 0
    AND "released_quantity" >= 0
    AND "consumed_quantity" >= 0
    AND "released_quantity" + "consumed_quantity" <= "quantity"
);
