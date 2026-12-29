-- AUT-3994: the booking keeps the agreed daily rate, so a later change on the vehicle only affects new bookings.
ALTER TABLE "loaner_bookings" ADD COLUMN "agreed_daily_rate_cents" INTEGER;
ALTER TABLE "loaner_bookings" ADD COLUMN "daily_rate_reason" TEXT;

-- Existing bookings keep the rate they show today; closed ones too, so their protocol does not change later.
UPDATE "loaner_bookings" AS b
SET "agreed_daily_rate_cents" = v."daily_rate_cents"
FROM "loaner_vehicles" AS v
WHERE v."tenant_id" = b."tenant_id"
  AND v."id" = b."loaner_vehicle_id";
