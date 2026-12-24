ALTER TABLE "workshop_booking_requests"
  ADD COLUMN "otp_resend_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "otp_suppressed" BOOLEAN NOT NULL DEFAULT false;
