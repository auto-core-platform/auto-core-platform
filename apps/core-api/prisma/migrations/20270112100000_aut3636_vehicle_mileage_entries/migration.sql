-- AUT-3636: odometer readings recorded in the vehicle file.
-- CreateTable
CREATE TABLE "vehicle_mileage_entries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "mileage" INTEGER NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_mileage_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_mileage_entries_tenant_id_vehicle_id_recorded_at_idx" ON "vehicle_mileage_entries"("tenant_id", "vehicle_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "vehicle_mileage_entries" ADD CONSTRAINT "vehicle_mileage_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_mileage_entries" ADD CONSTRAINT "vehicle_mileage_entries_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
