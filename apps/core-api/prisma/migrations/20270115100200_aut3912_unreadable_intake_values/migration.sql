-- AUT-3912: km and fuel can be recorded as "not readable" (towed car with a dead battery).
ALTER TABLE "workshop_orders"
  ADD COLUMN "odometer_unreadable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "fuel_level_unreadable" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "workshop_check_ins"
  ADD COLUMN "odometer_unreadable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "fuel_level_unreadable" BOOLEAN NOT NULL DEFAULT false;
