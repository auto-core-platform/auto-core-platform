-- AUT-1918: an estimate-only order is created without intake data; no invented 0 km / 0 % is stored.
ALTER TABLE "workshop_orders" ALTER COLUMN "odometer" DROP NOT NULL;
ALTER TABLE "workshop_orders" ALTER COLUMN "fuel_level" DROP NOT NULL;
