-- AUT-3604: §57a sticker month noted at the purchase (YYYY-MM); receiving writes it to the vehicle's inspection records.
ALTER TABLE "vehicle_purchases" ADD COLUMN "pickerl_valid_until" VARCHAR(7);
