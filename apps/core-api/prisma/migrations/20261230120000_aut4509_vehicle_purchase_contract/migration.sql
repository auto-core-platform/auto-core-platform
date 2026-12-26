-- CreateEnum
CREATE TYPE "VehiclePurchasePaymentWay" AS ENUM ('BANK_TRANSFER', 'CASH');

-- AlterTable
ALTER TABLE "vehicle_purchases" ADD COLUMN     "handed_over_documents" TEXT,
ADD COLUMN     "key_count" INTEGER,
ADD COLUMN     "known_accidents" TEXT,
ADD COLUMN     "known_defects" TEXT,
ADD COLUMN     "loan_amount" DECIMAL(12,2),
ADD COLUMN     "loan_bank" TEXT,
ADD COLUMN     "loan_open" BOOLEAN,
ADD COLUMN     "payment_way" "VehiclePurchasePaymentWay";

-- CreateTable
CREATE TABLE "vehicle_purchase_contract_versions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_purchase_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "text_version" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshot_sha256" TEXT NOT NULL,
    "archive_bucket" TEXT NOT NULL,
    "archive_key" TEXT NOT NULL,
    "archive_generation" TEXT NOT NULL,
    "archive_sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_purchase_contract_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_purchase_contract_versions_tenant_id_idx" ON "vehicle_purchase_contract_versions"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_purchase_contract_versions_tenant_id_vehicle_purcha_key" ON "vehicle_purchase_contract_versions"("tenant_id", "vehicle_purchase_id", "version");

-- AddForeignKey
ALTER TABLE "vehicle_purchase_contract_versions" ADD CONSTRAINT "vehicle_purchase_contract_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_contract_versions" ADD CONSTRAINT "vehicle_purchase_contract_versions_tenant_id_vehicle_purch_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

