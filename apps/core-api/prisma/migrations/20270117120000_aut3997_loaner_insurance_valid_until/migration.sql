-- AUT-3997: last day of the insurance cover of a loaner vehicle.
ALTER TABLE "loaner_vehicles" ADD COLUMN "insurance_valid_until" DATE;
