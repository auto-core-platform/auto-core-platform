-- AUT-3575: keep the reservation deposit on the sale once the reservation is cleared at finalize.
ALTER TABLE "vehicle_sales" ADD COLUMN "reservation_deposit_snapshot" DECIMAL(12, 2);
