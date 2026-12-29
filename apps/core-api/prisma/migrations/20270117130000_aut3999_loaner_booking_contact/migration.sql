-- AUT-3999: the latest contact with the customer of a loaner booking.
ALTER TABLE "loaner_bookings" ADD COLUMN "contacted_at" TIMESTAMP(3);
ALTER TABLE "loaner_bookings" ADD COLUMN "contacted_by_user_id" TEXT;
ALTER TABLE "loaner_bookings" ADD COLUMN "contacted_by_name" TEXT;
ALTER TABLE "loaner_bookings" ADD COLUMN "contact_note" VARCHAR(200);
