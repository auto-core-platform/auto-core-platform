-- AUT-3987: driver data of loans, kept after a GDPR erasure and anonymised after the retention period.
CREATE TYPE "LoanerDriverHoldReason" AS ENUM ('OPEN_DAMAGE', 'OPEN_INQUIRY', 'LEGAL_DISPUTE');

ALTER TABLE "legal_entities" ADD COLUMN "loaner_driver_retention_months" INTEGER;
ALTER TABLE "legal_entities" ADD CONSTRAINT "legal_entities_loaner_driver_retention_months_check"
  CHECK ("loaner_driver_retention_months" BETWEEN 12 AND 36);

CREATE TABLE "loaner_driver_records" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "loaner_booking_id" TEXT NOT NULL,
    "company_name" TEXT,
    "first_name" TEXT,
    "last_name" TEXT,
    "address_street" TEXT,
    "address_zip" TEXT,
    "address_city" TEXT,
    "address_country" TEXT,
    "plate" TEXT,
    "handed_over_at" TIMESTAMP(3) NOT NULL,
    "returned_at" TIMESTAMP(3) NOT NULL,
    "hold_reason" "LoanerDriverHoldReason",
    "hold_set_by_user_id" TEXT,
    "hold_set_at" TIMESTAMP(3),
    "anonymised_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loaner_driver_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "loaner_driver_records_tenant_id_id_key" ON "loaner_driver_records"("tenant_id", "id");
CREATE UNIQUE INDEX "loaner_driver_records_tenant_id_loaner_booking_id_key" ON "loaner_driver_records"("tenant_id", "loaner_booking_id");
CREATE INDEX "loaner_driver_records_tenant_id_idx" ON "loaner_driver_records"("tenant_id");
CREATE INDEX "loaner_driver_records_tenant_id_returned_at_idx" ON "loaner_driver_records"("tenant_id", "returned_at");

ALTER TABLE "loaner_driver_records" ADD CONSTRAINT "loaner_driver_records_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loaner_driver_records" ADD CONSTRAINT "loaner_driver_records_tenant_id_loaner_booking_id_fkey"
  FOREIGN KEY ("tenant_id", "loaner_booking_id") REFERENCES "loaner_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
