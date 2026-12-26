-- AUT-4568: append-only NoVA status history per car and the contained NoVA of a vehicle purchase.
-- Expand-only: new enums, table and nullable column. No backfill: existing cars stay UNKNOWN.

-- CreateEnum
CREATE TYPE "VehicleNovaStatus" AS ENUM ('UNKNOWN', 'NOT_PAID', 'PAID', 'EXEMPT');

-- CreateEnum
CREATE TYPE "VehicleNovaSource" AS ENUM ('PURCHASE', 'OWN_SALE', 'DEALER_REGISTRATION', 'MANUAL');

-- AlterTable
ALTER TABLE "vehicle_purchases" ADD COLUMN     "contained_nova_amount" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "vehicle_nova_entries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "status" "VehicleNovaStatus" NOT NULL,
    "paid_on" DATE,
    "amount" DECIMAL(12,2),
    "source" "VehicleNovaSource",
    "reason" TEXT,
    "vehicle_purchase_id" TEXT,
    "document_storage_bucket" TEXT,
    "document_storage_key" TEXT,
    "document_filename" TEXT,
    "document_content_type" TEXT,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "vehicle_nova_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_nova_entries_tenant_id_idx" ON "vehicle_nova_entries"("tenant_id");

-- CreateIndex
CREATE INDEX "vehicle_nova_entries_tenant_id_vehicle_id_createdAt_idx" ON "vehicle_nova_entries"("tenant_id", "vehicle_id", "createdAt");

-- AddForeignKey
ALTER TABLE "vehicle_nova_entries" ADD CONSTRAINT "vehicle_nova_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_nova_entries" ADD CONSTRAINT "vehicle_nova_entries_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_nova_entries" ADD CONSTRAINT "vehicle_nova_entries_tenant_id_vehicle_purchase_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_nova_entries" ADD CONSTRAINT "vehicle_nova_entries_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
