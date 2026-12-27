-- AUT-3164: stocktake protocol keeps the value fixed at posting and remembers requested recounts that were never entered.
ALTER TABLE "inventory_count_lines" ADD COLUMN "recount_missed" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "inventory_count_item_values" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "count_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "unit_value" DECIMAL(12,4) NOT NULL,
    "value_source" "StockAdjustmentValueSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_count_item_values_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inventory_count_item_values_tenant_id_count_id_catalog_item_key" ON "inventory_count_item_values"("tenant_id", "count_id", "catalog_item_id");

ALTER TABLE "inventory_count_item_values" ADD CONSTRAINT "inventory_count_item_values_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inventory_count_item_values" ADD CONSTRAINT "inventory_count_item_values_tenant_id_count_id_fkey" FOREIGN KEY ("tenant_id", "count_id") REFERENCES "inventory_counts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
