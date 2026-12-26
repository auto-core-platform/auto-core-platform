-- AUT-4628: real time of handover and return, with the time of entry, user and reason.
CREATE TYPE "LoanerTimeReason" AS ENUM ('KEY_BOX', 'FORGOTTEN', 'OTHER');

ALTER TABLE "loaner_bookings"
  ADD COLUMN "handover_entered_at" TIMESTAMP(3),
  ADD COLUMN "handover_entered_by_user_id" TEXT,
  ADD COLUMN "handover_time_reason" "LoanerTimeReason",
  ADD COLUMN "return_entered_at" TIMESTAMP(3),
  ADD COLUMN "return_entered_by_user_id" TEXT,
  ADD COLUMN "return_time_reason" "LoanerTimeReason";
