-- AUT-1712: purchase captures fuel type and power so they reach the vehicle on receipt.
-- Rollback:
--   ALTER TABLE vehicle_purchases DROP COLUMN fuel_type, DROP COLUMN power_kw;
ALTER TABLE "vehicle_purchases" ADD COLUMN "fuel_type" TEXT;
ALTER TABLE "vehicle_purchases" ADD COLUMN "power_kw" INTEGER;
