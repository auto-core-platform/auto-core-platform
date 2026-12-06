-- CreateEnum
CREATE TYPE "PutawayLineStatus" AS ENUM ('OPEN', 'DONE');

-- CreateTable
CREATE TABLE "putaway_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "purchase_order_item_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "receiving_bin_id" TEXT NOT NULL,
    "quantity_received" DECIMAL(10,3) NOT NULL,
    "quantity_stored" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "status" "PutawayLineStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "putaway_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "putaway_lines_tenant_id_id_key" ON "putaway_lines"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "putaway_lines_tenant_id_purchase_order_item_id_key" ON "putaway_lines"("tenant_id", "purchase_order_item_id");

-- CreateIndex
CREATE INDEX "putaway_lines_tenant_id_site_id_status_idx" ON "putaway_lines"("tenant_id", "site_id", "status");

-- AddForeignKey
ALTER TABLE "putaway_lines" ADD CONSTRAINT "putaway_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_lines" ADD CONSTRAINT "putaway_lines_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_lines" ADD CONSTRAINT "putaway_lines_tenant_id_purchase_order_item_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_item_id") REFERENCES "purchase_order_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "putaway_lines" ADD CONSTRAINT "putaway_lines_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
