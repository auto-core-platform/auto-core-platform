-- AUT-4545: lines of a vehicle sale (accessory, fitting, transfer, other, discount).
-- Expand-only: new enums, table and nullable columns. No backfill: a sale without lines is read as one vehicle line.

-- CreateEnum
CREATE TYPE "VehicleSaleLineType" AS ENUM ('VEHICLE', 'ACCESSORY', 'FITTING', 'TRANSFER', 'OTHER', 'DISCOUNT');

-- CreateEnum
CREATE TYPE "VehicleSaleLineTaxRule" AS ENUM ('STANDARD');

-- AlterTable
ALTER TABLE "finance_settings" ADD COLUMN     "default_revenue_group_accessory_id" INTEGER,
ADD COLUMN     "default_revenue_group_transfer_id" INTEGER,
ADD COLUMN     "default_revenue_group_vehicle_standard_id" INTEGER;

-- AlterTable
ALTER TABLE "vehicle_sales" ADD COLUMN     "total_gross" DECIMAL(12,2);

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "line_discount_gross" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "vehicle_sale_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "vehicle_sale_id" TEXT NOT NULL,
    "line_type" "VehicleSaleLineType" NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "unit_price_gross" DECIMAL(12,2) NOT NULL,
    "total_gross" DECIMAL(12,2) NOT NULL,
    "tax_rule" "VehicleSaleLineTaxRule" NOT NULL DEFAULT 'STANDARD',
    "tax_rate" DECIMAL(5,2) NOT NULL,
    "discount_target_line_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_sale_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_sale_lines_tenant_id_idx" ON "vehicle_sale_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "vehicle_sale_lines_tenant_id_site_id_idx" ON "vehicle_sale_lines"("tenant_id", "site_id");

-- CreateIndex
CREATE INDEX "vehicle_sale_lines_tenant_id_vehicle_sale_id_idx" ON "vehicle_sale_lines"("tenant_id", "vehicle_sale_id");

-- CreateIndex
CREATE INDEX "vehicle_sale_lines_tenant_id_discount_target_line_id_idx" ON "vehicle_sale_lines"("tenant_id", "discount_target_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_sale_lines_tenant_id_id_key" ON "vehicle_sale_lines"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "vehicle_sale_lines" ADD CONSTRAINT "vehicle_sale_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_sale_lines" ADD CONSTRAINT "vehicle_sale_lines_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_sale_lines" ADD CONSTRAINT "vehicle_sale_lines_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_sale_lines" ADD CONSTRAINT "vehicle_sale_lines_tenant_id_discount_target_line_id_fkey" FOREIGN KEY ("tenant_id", "discount_target_line_id") REFERENCES "vehicle_sale_lines"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

