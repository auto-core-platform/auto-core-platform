-- AUT-1962: promised pickup time, callback phone and approval limit captured at intake.
ALTER TABLE "workshop_orders"
  ADD COLUMN "pickup_promised_at" TIMESTAMP(3),
  ADD COLUMN "callback_phone" TEXT,
  ADD COLUMN "approval_limit_cents" INTEGER;
