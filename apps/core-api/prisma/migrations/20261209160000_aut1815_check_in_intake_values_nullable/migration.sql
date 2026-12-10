-- AUT-1815: the check-in draft starts without km/fuel when the order has none; completing requires both.
ALTER TABLE "workshop_check_ins" ALTER COLUMN "odometer" DROP NOT NULL;
ALTER TABLE "workshop_check_ins" ALTER COLUMN "fuel_level" DROP NOT NULL;
