-- AUT-4551: an accessory of a vehicle sale from the parts store, and its line on the internal order.
-- Expand-only: two nullable columns. No backfill.

-- AlterTable
ALTER TABLE "vehicle_sale_lines" ADD COLUMN     "catalog_item_id" TEXT,
ADD COLUMN     "workshop_task_line_item_id" TEXT;

-- CreateIndex
CREATE INDEX "vehicle_sale_lines_tenant_id_catalog_item_id_idx" ON "vehicle_sale_lines"("tenant_id", "catalog_item_id");

-- CreateIndex
CREATE INDEX "vehicle_sale_lines_workshop_task_line_item_id_idx" ON "vehicle_sale_lines"("workshop_task_line_item_id");

-- AddForeignKey
ALTER TABLE "vehicle_sale_lines" ADD CONSTRAINT "vehicle_sale_lines_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_sale_lines" ADD CONSTRAINT "vehicle_sale_lines_workshop_task_line_item_id_fkey" FOREIGN KEY ("workshop_task_line_item_id") REFERENCES "workshop_task_line_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
