-- AUT-3990: drivers of a loaner hand-over and the permission to drive abroad. Expand-only.
ALTER TABLE "loaner_bookings" ADD COLUMN "abroad_allowed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "loaner_bookings" ADD COLUMN "abroad_countries" VARCHAR(200);

CREATE TABLE "loaner_booking_drivers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "is_customer" BOOLEAN NOT NULL DEFAULT false,
    "name" VARCHAR(200),
    "address_street" VARCHAR(200),
    "address_zip" VARCHAR(20),
    "address_city" VARCHAR(100),
    "address_country" VARCHAR(100),
    "licence_class" VARCHAR(20),
    "licence_valid_until" DATE,
    "licence_no_expiry" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loaner_booking_drivers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loaner_booking_drivers_tenant_id_id_key" ON "loaner_booking_drivers"("tenant_id", "id");
CREATE UNIQUE INDEX "loaner_booking_drivers_tenant_id_booking_id_position_key" ON "loaner_booking_drivers"("tenant_id", "booking_id", "position");
CREATE INDEX "loaner_booking_drivers_tenant_id_idx" ON "loaner_booking_drivers"("tenant_id");

ALTER TABLE "loaner_booking_drivers" ADD CONSTRAINT "loaner_booking_drivers_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loaner_booking_drivers" ADD CONSTRAINT "loaner_booking_drivers_tenant_id_booking_id_fkey"
  FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "loaner_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
