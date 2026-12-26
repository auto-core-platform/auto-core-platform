-- AUT-4603: arrival check of a car (damage, missing parts, keys, papers) and claims. Expand only.

-- CreateEnum
CREATE TYPE "VehicleArrivalOrigin" AS ENUM ('DELIVERY', 'TRADE_IN', 'TRANSFER');

-- CreateEnum
CREATE TYPE "VehicleTransportClaimParty" AS ENUM ('CARRIER', 'MANUFACTURER');

-- CreateEnum
CREATE TYPE "VehicleTransportClaimStatus" AS ENUM ('OPEN', 'CLOSED');

-- AlterEnum
ALTER TYPE "NotificationEventType" ADD VALUE 'VEHICLE_ARRIVAL_FINDING';

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "claim_follow_up_days" INTEGER;

-- CreateTable
CREATE TABLE "vehicle_arrival_checks" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "client_request_id" VARCHAR(64) NOT NULL,
    "origin" "VehicleArrivalOrigin" NOT NULL,
    "carrier_vendor_id" TEXT,
    "vin" TEXT,
    "mileage" INTEGER,
    "key_count" INTEGER,
    "papers_present" BOOLEAN,
    "missing_items" TEXT[],
    "has_findings" BOOLEAN NOT NULL,
    "driver_name" VARCHAR(120),
    "signature_data_url" TEXT,
    "repair_workshop_order_id" TEXT,
    "cleared_at" TIMESTAMP(3),
    "checked_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_arrival_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_arrival_damages" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "check_id" TEXT NOT NULL,
    "place" VARCHAR(100) NOT NULL,
    "note" VARCHAR(500),
    "photo_data_url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_arrival_damages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_transport_claims" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "check_id" TEXT NOT NULL,
    "against" "VehicleTransportClaimParty" NOT NULL,
    "vendor_id" TEXT,
    "reported_on" DATE,
    "claim_number" VARCHAR(60),
    "expected_amount" DECIMAL(12,2),
    "refund_amount" DECIMAL(12,2),
    "refund_received_on" DATE,
    "refund_ledger_entry_id" TEXT,
    "follow_up_on" DATE,
    "status" "VehicleTransportClaimStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_transport_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_arrival_checks_tenant_id_vehicle_id_idx" ON "vehicle_arrival_checks"("tenant_id", "vehicle_id");

-- CreateIndex
CREATE INDEX "vehicle_arrival_checks_tenant_id_site_id_createdAt_idx" ON "vehicle_arrival_checks"("tenant_id", "site_id", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_arrival_checks_tenant_id_id_key" ON "vehicle_arrival_checks"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_arrival_checks_tenant_id_client_request_id_key" ON "vehicle_arrival_checks"("tenant_id", "client_request_id");

-- CreateIndex
CREATE INDEX "vehicle_arrival_damages_tenant_id_check_id_idx" ON "vehicle_arrival_damages"("tenant_id", "check_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_arrival_damages_tenant_id_id_key" ON "vehicle_arrival_damages"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "vehicle_transport_claims_tenant_id_status_follow_up_on_idx" ON "vehicle_transport_claims"("tenant_id", "status", "follow_up_on");

-- CreateIndex
CREATE INDEX "vehicle_transport_claims_tenant_id_check_id_idx" ON "vehicle_transport_claims"("tenant_id", "check_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_transport_claims_tenant_id_id_key" ON "vehicle_transport_claims"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "vehicle_arrival_checks" ADD CONSTRAINT "vehicle_arrival_checks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_arrival_checks" ADD CONSTRAINT "vehicle_arrival_checks_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_arrival_checks" ADD CONSTRAINT "vehicle_arrival_checks_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_arrival_checks" ADD CONSTRAINT "vehicle_arrival_checks_tenant_id_carrier_vendor_id_fkey" FOREIGN KEY ("tenant_id", "carrier_vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_arrival_checks" ADD CONSTRAINT "vehicle_arrival_checks_tenant_id_repair_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "repair_workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_arrival_damages" ADD CONSTRAINT "vehicle_arrival_damages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_arrival_damages" ADD CONSTRAINT "vehicle_arrival_damages_tenant_id_check_id_fkey" FOREIGN KEY ("tenant_id", "check_id") REFERENCES "vehicle_arrival_checks"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_transport_claims" ADD CONSTRAINT "vehicle_transport_claims_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_transport_claims" ADD CONSTRAINT "vehicle_transport_claims_tenant_id_check_id_fkey" FOREIGN KEY ("tenant_id", "check_id") REFERENCES "vehicle_arrival_checks"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_transport_claims" ADD CONSTRAINT "vehicle_transport_claims_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
