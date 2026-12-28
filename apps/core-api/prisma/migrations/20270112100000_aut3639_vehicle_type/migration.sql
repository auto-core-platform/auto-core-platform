-- AUT-3639: vehicle type (car, light truck, motorcycle, trailer). Null when not recorded.
ALTER TABLE "vehicles" ADD COLUMN "vehicle_type" TEXT;
