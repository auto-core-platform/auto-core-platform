ALTER TABLE "workshop_booking_requests" ADD COLUMN "retention_hold" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "workshop_booking_requests" ADD COLUMN "anonymized_at" TIMESTAMP(3);

-- Existing tenants stay NULL (the job only counts). The default applies to tenants created from now on.
ALTER TABLE "tenants" ADD COLUMN "booking_retention_approved_at" TIMESTAMP(3);
ALTER TABLE "tenants" ALTER COLUMN "booking_retention_approved_at" SET DEFAULT CURRENT_TIMESTAMP;

-- A tenant without any booking request has no old stock to review.
UPDATE "tenants" SET "booking_retention_approved_at" = CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "workshop_booking_requests" r WHERE r."tenant_id" = "tenants"."id"
);
