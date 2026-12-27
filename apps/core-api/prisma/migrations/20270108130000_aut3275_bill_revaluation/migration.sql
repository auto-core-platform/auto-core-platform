-- AlterTable
ALTER TABLE "legal_entities" ADD COLUMN     "freight_in_inventory_cost" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "inventory_revaluations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "purchase_invoice_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "stock_amount" DECIMAL(12,2) NOT NULL,
    "price_difference_amount" DECIMAL(12,2) NOT NULL,
    "after_booking_seq" BIGINT,
    "reverses_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "inventory_revaluations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_revaluations_tenant_id_purchase_invoice_id_idx" ON "inventory_revaluations"("tenant_id", "purchase_invoice_id");

-- CreateIndex
CREATE INDEX "inventory_revaluations_tenant_id_legal_entity_id_catalog_it_idx" ON "inventory_revaluations"("tenant_id", "legal_entity_id", "catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_revaluations_tenant_id_id_key" ON "inventory_revaluations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_revaluations_tenant_id_reverses_id_key" ON "inventory_revaluations"("tenant_id", "reverses_id");

-- AddForeignKey
ALTER TABLE "inventory_revaluations" ADD CONSTRAINT "inventory_revaluations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_revaluations" ADD CONSTRAINT "inventory_revaluations_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_revaluations" ADD CONSTRAINT "inventory_revaluations_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_revaluations" ADD CONSTRAINT "inventory_revaluations_tenant_id_purchase_invoice_id_fkey" FOREIGN KEY ("tenant_id", "purchase_invoice_id") REFERENCES "purchase_invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_revaluations" ADD CONSTRAINT "inventory_revaluations_tenant_id_reverses_id_fkey" FOREIGN KEY ("tenant_id", "reverses_id") REFERENCES "inventory_revaluations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Packaging goes into the cost price like freight.
ALTER TYPE "PurchaseCostType" ADD VALUE 'PACKAGING' AFTER 'FREIGHT';

-- What posting booked per unit, so that a later goods receipt can clear it.
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "booked_unit_difference" DECIMAL(12,4);
