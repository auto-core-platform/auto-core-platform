-- AUT-3363: a confirmed sales order holds its stock on the bin.
CREATE TABLE "sales_order_item_reservations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "sales_order_item_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_order_item_reservations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sales_order_item_reservations_tenant_id_idx" ON "sales_order_item_reservations"("tenant_id");
CREATE INDEX "sales_order_item_reservations_tenant_id_sales_order_item_id_idx" ON "sales_order_item_reservations"("tenant_id", "sales_order_item_id");
CREATE INDEX "sales_order_item_reservations_tenant_id_site_id_catalog_ite_idx" ON "sales_order_item_reservations"("tenant_id", "site_id", "catalog_item_id");

ALTER TABLE "sales_order_item_reservations" ADD CONSTRAINT "sales_order_item_reservations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_order_item_reservations" ADD CONSTRAINT "sales_order_item_reservations_tenant_id_sales_order_item_i_fkey" FOREIGN KEY ("tenant_id", "sales_order_item_id") REFERENCES "sales_order_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_order_item_reservations" ADD CONSTRAINT "sales_order_item_reservations_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_order_item_reservations" ADD CONSTRAINT "sales_order_item_reservations_tenant_id_site_id_location_i_fkey" FOREIGN KEY ("tenant_id", "site_id", "location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sales_order_item_reservations" ADD CONSTRAINT "sales_order_item_reservations_quantity_check" CHECK ("quantity" > 0);
