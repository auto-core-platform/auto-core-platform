-- AUT-4030: additive, nullable; keeps the vehicle mileage a directly accepted order overwrote.
ALTER TABLE "workshop_orders" ADD COLUMN "mileage_before_intake" JSONB;
