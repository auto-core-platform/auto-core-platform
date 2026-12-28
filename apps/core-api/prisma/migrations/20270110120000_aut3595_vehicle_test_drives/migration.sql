-- AUT-3595: who drove a stock car on a test drive.
CREATE TABLE "vehicle_test_drives" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "plate" TEXT NOT NULL,
    "mileage_out" INTEGER,
    "known_damages" TEXT,
    "driver_name" TEXT,
    "driver_company_name" TEXT,
    "driver_address" TEXT,
    "driver_phone" TEXT,
    "licence_checked" BOOLEAN NOT NULL,
    "licence_checked_name" TEXT,
    "erase_after" TIMESTAMP(3),
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_test_drives_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "vehicle_test_drives_tenant_id_id_key" ON "vehicle_test_drives"("tenant_id", "id");
CREATE INDEX "vehicle_test_drives_tenant_id_idx" ON "vehicle_test_drives"("tenant_id");
CREATE INDEX "vehicle_test_drives_tenant_id_vehicle_id_idx" ON "vehicle_test_drives"("tenant_id", "vehicle_id");
CREATE INDEX "vehicle_test_drives_tenant_id_customer_id_idx" ON "vehicle_test_drives"("tenant_id", "customer_id");
CREATE INDEX "vehicle_test_drives_tenant_id_erase_after_idx" ON "vehicle_test_drives"("tenant_id", "erase_after");

ALTER TABLE "vehicle_test_drives" ADD CONSTRAINT "vehicle_test_drives_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_test_drives" ADD CONSTRAINT "vehicle_test_drives_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_test_drives" ADD CONSTRAINT "vehicle_test_drives_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_test_drives" ADD CONSTRAINT "vehicle_test_drives_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
