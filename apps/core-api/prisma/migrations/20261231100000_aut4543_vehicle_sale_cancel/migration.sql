-- AUT-4543: a vehicle sale draft can be cancelled with a reason. Existing rows stay unchanged.
ALTER TABLE "vehicle_sales"
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMP(3);
