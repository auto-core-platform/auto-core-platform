-- AUT-1151 (ADR-0041 §4-6): booking requests, idempotency keys, solved ALTCHA challenges, per-site caps. Expand-only.

-- CreateEnum
CREATE TYPE "WorkshopBookingRequestStatus" AS ENUM ('PENDING_VERIFICATION', 'HELD', 'ACCEPTED', 'REJECTED', 'EXPIRED');

-- AlterTable
ALTER TABLE "workshop_online_booking_settings" ADD COLUMN     "daily_online_cap" INTEGER NOT NULL DEFAULT 4,
ADD COLUMN     "hold_ttl_hours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN     "max_days_ahead" INTEGER NOT NULL DEFAULT 42,
ADD COLUMN     "max_open_holds" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "min_lead_hours" INTEGER NOT NULL DEFAULT 24,
ADD COLUMN     "online_share_percent" INTEGER NOT NULL DEFAULT 50;

-- CreateTable
CREATE TABLE "workshop_booking_requests" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "status" "WorkshopBookingRequestStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "appointment_type_id" TEXT NOT NULL,
    "customer_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "email_normalized" VARCHAR(254) NOT NULL,
    "plate" VARCHAR(20) NOT NULL,
    "plate_normalized" VARCHAR(20) NOT NULL,
    "phone" VARCHAR(40),
    "vehicle_label" VARCHAR(120),
    "message" VARCHAR(500),
    "locale" VARCHAR(2) NOT NULL DEFAULT 'de',
    "otp_hash" VARCHAR(64),
    "otp_issued_at" TIMESTAMP(3),
    "otp_attempts" INTEGER NOT NULL DEFAULT 0,
    "verified_at" TIMESTAMP(3),
    "bay_id" TEXT,
    "scheduled_start_at" TIMESTAMP(3),
    "scheduled_end_at" TIMESTAMP(3),
    "hold_expires_at" TIMESTAMP(3),
    "pending_expires_at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workshop_booking_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workshop_booking_request_idempotency" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "booking_request_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workshop_booking_request_idempotency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workshop_altcha_challenges" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "challenge_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workshop_altcha_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workshop_booking_requests_tenant_id_site_id_status_hold_exp_idx" ON "workshop_booking_requests"("tenant_id", "site_id", "status", "hold_expires_at");

-- CreateIndex
CREATE INDEX "workshop_booking_requests_tenant_id_site_id_status_email_no_idx" ON "workshop_booking_requests"("tenant_id", "site_id", "status", "email_normalized");

-- CreateIndex
CREATE INDEX "workshop_booking_requests_tenant_id_site_id_status_plate_no_idx" ON "workshop_booking_requests"("tenant_id", "site_id", "status", "plate_normalized");

-- CreateIndex
CREATE INDEX "workshop_booking_requests_tenant_id_site_id_bay_id_status_s_idx" ON "workshop_booking_requests"("tenant_id", "site_id", "bay_id", "status", "scheduled_start_at");

-- CreateIndex
CREATE UNIQUE INDEX "workshop_booking_requests_tenant_id_id_key" ON "workshop_booking_requests"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "workshop_booking_request_idempotency_tenant_id_booking_requ_idx" ON "workshop_booking_request_idempotency"("tenant_id", "booking_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "workshop_booking_request_idempotency_tenant_id_site_id_key_key" ON "workshop_booking_request_idempotency"("tenant_id", "site_id", "key");

-- CreateIndex
CREATE INDEX "workshop_altcha_challenges_expires_at_idx" ON "workshop_altcha_challenges"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "workshop_altcha_challenges_tenant_id_challenge_hash_key" ON "workshop_altcha_challenges"("tenant_id", "challenge_hash");

-- AddForeignKey
ALTER TABLE "workshop_booking_requests" ADD CONSTRAINT "workshop_booking_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_booking_requests" ADD CONSTRAINT "workshop_booking_requests_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_booking_requests" ADD CONSTRAINT "workshop_booking_requests_tenant_id_appointment_type_id_fkey" FOREIGN KEY ("tenant_id", "appointment_type_id") REFERENCES "workshop_appointment_types"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_booking_requests" ADD CONSTRAINT "workshop_booking_requests_tenant_id_bay_id_fkey" FOREIGN KEY ("tenant_id", "bay_id") REFERENCES "bays"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_booking_request_idempotency" ADD CONSTRAINT "workshop_booking_request_idempotency_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_booking_request_idempotency" ADD CONSTRAINT "workshop_booking_request_idempotency_tenant_id_booking_req_fkey" FOREIGN KEY ("tenant_id", "booking_request_id") REFERENCES "workshop_booking_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_altcha_challenges" ADD CONSTRAINT "workshop_altcha_challenges_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ranges of ADR-0041 §3.
ALTER TABLE "workshop_online_booking_settings"
  ADD CONSTRAINT "workshop_online_booking_settings_caps_check"
  CHECK (
    "daily_online_cap" >= 0
    AND "max_open_holds" >= 0
    AND "online_share_percent" BETWEEN 1 AND 100
    AND "hold_ttl_hours" BETWEEN 2 AND 72
    AND "min_lead_hours" >= 0
    AND "max_days_ahead" >= 1
  );
