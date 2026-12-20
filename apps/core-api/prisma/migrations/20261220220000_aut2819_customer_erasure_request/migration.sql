-- AUT-2819: GDPR erasure request ("Löschung vormerken") tracking on customers.
-- Expand-only: four nullable columns.
ALTER TABLE "customers"
  ADD COLUMN "erasure_requested_at" TIMESTAMP(3),
  ADD COLUMN "erasure_requested_by_user_id" TEXT,
  ADD COLUMN "erasure_response_due_at" TIMESTAMP(3),
  ADD COLUMN "erasure_response_completed_at" TIMESTAMP(3);
