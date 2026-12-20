-- AUT-2650: vehicle handover recorded on the order (nullable date + user, no new status, no data change).
ALTER TABLE "workshop_orders"
  ADD COLUMN "vehicle_handed_over_at" TIMESTAMP(3),
  ADD COLUMN "vehicle_handed_over_by" TEXT;
