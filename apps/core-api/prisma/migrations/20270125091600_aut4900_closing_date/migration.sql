-- AUT-4900: a month in closing. Days after the lock up to this day take bookings of accounting, admin and owner only.
-- Empty: no month is in closing, as before.
ALTER TABLE "legal_entity_finance_settings" ADD COLUMN "closing_date" TIMESTAMP(3);
