-- AUT-4555: NoVA line on a vehicle sale (slice B4).
-- Expand-only: new enum values, a new enum and nullable columns. No backfill: no existing document holds a
-- NoVA line.

-- AlterEnum
ALTER TYPE "VehicleSaleLineType" ADD VALUE 'NOVA';
ALTER TYPE "VehicleSaleLineTaxRule" ADD VALUE 'NOVA';
ALTER TYPE "InvoiceItemNonRevenue" ADD VALUE 'NOVA';

-- CreateEnum
CREATE TYPE "VehicleSaleNovaSource" AS ENUM ('CALCULATOR', 'MANUAL');

-- AlterTable
ALTER TABLE "vehicle_sale_lines" ADD COLUMN     "nova_source" "VehicleSaleNovaSource",
ADD COLUMN     "nova_input" JSONB,
ADD COLUMN     "nova_tariff_version" TEXT,
ADD COLUMN     "nova_warnings" JSONB;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "nova_details" JSONB;

-- AlterTable
ALTER TABLE "vehicle_nova_entries" ADD COLUMN     "vehicle_sale_id" TEXT;

-- AddForeignKey
ALTER TABLE "vehicle_nova_entries" ADD CONSTRAINT "vehicle_nova_entries_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
