-- AUT-4600: a bank or leasing company pays or buys a vehicle sale.
-- Expand-only: new enums, table and a defaulted column. A sale without a row is paid with own money.

-- CreateEnum
CREATE TYPE "VehicleSaleFinancingKind" AS ENUM ('LOAN', 'LEASING');

-- CreateEnum
CREATE TYPE "VehicleSaleFinancingState" AS ENUM ('REQUESTED', 'APPROVED', 'REFUSED', 'PAPERS_SENT', 'PAID_OUT');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "from_financer" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "vehicle_sale_financings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_sale_id" TEXT NOT NULL,
    "kind" "VehicleSaleFinancingKind" NOT NULL,
    "state" "VehicleSaleFinancingState" NOT NULL DEFAULT 'REQUESTED',
    "bank_name" TEXT,
    "financed_amount" DECIMAL(12,2),
    "driver_customer_id" TEXT,
    "contract_number" TEXT,
    "approval_valid_until" DATE,
    "contract_ends_on" DATE,
    "planned_handover_on" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_sale_financings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_sale_financings_tenant_id_idx" ON "vehicle_sale_financings"("tenant_id");

-- CreateIndex
CREATE INDEX "vehicle_sale_financings_tenant_id_driver_customer_id_idx" ON "vehicle_sale_financings"("tenant_id", "driver_customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_sale_financings_tenant_id_id_key" ON "vehicle_sale_financings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_sale_financings_tenant_id_vehicle_sale_id_key" ON "vehicle_sale_financings"("tenant_id", "vehicle_sale_id");

-- AddForeignKey
ALTER TABLE "vehicle_sale_financings" ADD CONSTRAINT "vehicle_sale_financings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_sale_financings" ADD CONSTRAINT "vehicle_sale_financings_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_sale_financings" ADD CONSTRAINT "vehicle_sale_financings_tenant_id_driver_customer_id_fkey" FOREIGN KEY ("tenant_id", "driver_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
