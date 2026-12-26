-- CreateEnum
CREATE TYPE "VehicleTradeInRevaluationKind" AS ENUM ('NEW_VALUE', 'TAKEN_OUT');

-- CreateEnum
CREATE TYPE "VehicleTradeInRevaluationStatus" AS ENUM ('PROPOSED', 'APPLIED');

-- AlterTable
ALTER TABLE "vehicle_purchases" ADD COLUMN     "agreed_condition" TEXT,
ADD COLUMN     "arrival_condition" TEXT,
ADD COLUMN     "arrival_mileage" INTEGER,
ADD COLUMN     "valid_until" DATE;

-- CreateTable
CREATE TABLE "vehicle_trade_in_revaluations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_sale_id" TEXT NOT NULL,
    "vehicle_purchase_id" TEXT NOT NULL,
    "kind" "VehicleTradeInRevaluationKind" NOT NULL DEFAULT 'NEW_VALUE',
    "status" "VehicleTradeInRevaluationStatus" NOT NULL DEFAULT 'PROPOSED',
    "old_value" DECIMAL(12,2) NOT NULL,
    "new_value" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "photos" JSONB NOT NULL,
    "signature_bucket" TEXT,
    "signature_key" TEXT,
    "signature_type" TEXT,
    "invoiced" BOOLEAN NOT NULL DEFAULT false,
    "stock_booked" BOOLEAN NOT NULL DEFAULT false,
    "applied_at" TIMESTAMP(3),
    "export_booked_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_trade_in_revaluations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_trade_in_revaluations_tenant_id_vehicle_sale_id_idx" ON "vehicle_trade_in_revaluations"("tenant_id", "vehicle_sale_id");

-- CreateIndex
CREATE INDEX "vehicle_trade_in_revaluations_tenant_id_vehicle_purchase_id_idx" ON "vehicle_trade_in_revaluations"("tenant_id", "vehicle_purchase_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_trade_in_revaluations_tenant_id_id_key" ON "vehicle_trade_in_revaluations"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "vehicle_trade_in_revaluations" ADD CONSTRAINT "vehicle_trade_in_revaluations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_trade_in_revaluations" ADD CONSTRAINT "vehicle_trade_in_revaluations_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_trade_in_revaluations" ADD CONSTRAINT "vehicle_trade_in_revaluations_tenant_id_vehicle_purchase_i_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

