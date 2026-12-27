-- AUT-3202: stop started work on a workshop order with a reason.
CREATE TYPE "WorkshopAbortCharge" AS ENUM ('NOTHING', 'TIME');

ALTER TABLE "workshop_orders"
  ADD COLUMN "aborted_at" TIMESTAMP(3),
  ADD COLUMN "abort_reason" VARCHAR(500),
  ADD COLUMN "abort_charge" "WorkshopAbortCharge";
