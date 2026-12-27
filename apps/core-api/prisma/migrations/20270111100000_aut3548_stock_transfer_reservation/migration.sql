-- AUT-3548: an approved stock transfer reserves its source stock until ship, cancel or 7 days.
-- CreateTable
CREATE TABLE "stock_transfer_reservations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "transfer_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "released_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,


    CONSTRAINT "stock_transfer_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_transfer_reservations_tenant_id_site_id_catalog_item__idx" ON "stock_transfer_reservations"("tenant_id", "site_id", "catalog_item_id");

-- CreateIndex
CREATE INDEX "stock_transfer_reservations_tenant_id_transfer_id_idx" ON "stock_transfer_reservations"("tenant_id", "transfer_id");

-- CreateIndex
CREATE INDEX "stock_transfer_reservations_tenant_id_released_at_expires_a_idx" ON "stock_transfer_reservations"("tenant_id", "released_at", "expires_at");

-- AddForeignKey
ALTER TABLE "stock_transfer_reservations" ADD CONSTRAINT "stock_transfer_reservations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_reservations" ADD CONSTRAINT "stock_transfer_reservations_tenant_id_transfer_id_fkey" FOREIGN KEY ("tenant_id", "transfer_id") REFERENCES "stock_transfers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
