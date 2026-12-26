-- AUT-4612: a reversal has its own booking day, and a corrected bank match may be booked on the day of the correction.
ALTER TABLE "payments" ADD COLUMN "reversed_on" DATE, ADD COLUMN "booked_on" DATE;
