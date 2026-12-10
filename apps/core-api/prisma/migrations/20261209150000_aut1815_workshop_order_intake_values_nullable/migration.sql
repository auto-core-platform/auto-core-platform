-- AUT-1815: odometer/fuel_level are "not captured" (NULL) until the real intake, not an invented 0.
ALTER TABLE "workshop_orders" ALTER COLUMN "odometer" DROP NOT NULL;
ALTER TABLE "workshop_orders" ALTER COLUMN "fuel_level" DROP NOT NULL;
