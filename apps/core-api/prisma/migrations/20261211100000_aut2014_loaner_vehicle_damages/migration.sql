-- CreateEnum
CREATE TYPE "LoanerDamageZone" AS ENUM ('FRONT', 'FRONT_LEFT', 'FRONT_RIGHT', 'LEFT', 'RIGHT', 'REAR', 'REAR_LEFT', 'REAR_RIGHT', 'ROOF', 'GLASS', 'WHEELS', 'INTERIOR');

-- CreateEnum
CREATE TYPE "LoanerDamagePhase" AS ENUM ('HANDOVER', 'RETURN');

-- CreateTable
CREATE TABLE "loaner_vehicle_damages" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "loaner_vehicle_id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "phase" "LoanerDamagePhase" NOT NULL,
    "zone" "LoanerDamageZone" NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "photo_data_url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loaner_vehicle_damages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loaner_vehicle_damages_tenant_id_id_key" ON "loaner_vehicle_damages"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "loaner_vehicle_damages_tenant_id_loaner_vehicle_id_idx" ON "loaner_vehicle_damages"("tenant_id", "loaner_vehicle_id");

-- CreateIndex
CREATE INDEX "loaner_vehicle_damages_tenant_id_booking_id_idx" ON "loaner_vehicle_damages"("tenant_id", "booking_id");

-- AddForeignKey
ALTER TABLE "loaner_vehicle_damages" ADD CONSTRAINT "loaner_vehicle_damages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loaner_vehicle_damages" ADD CONSTRAINT "loaner_vehicle_damages_tenant_id_loaner_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "loaner_vehicle_id") REFERENCES "loaner_vehicles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loaner_vehicle_damages" ADD CONSTRAINT "loaner_vehicle_damages_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "loaner_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
