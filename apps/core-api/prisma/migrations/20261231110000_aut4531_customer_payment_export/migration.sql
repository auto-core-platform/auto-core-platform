-- AUT-4531: a customer payment and its reversal are written into the booking file exactly once.
ALTER TABLE "payments"
ADD COLUMN     "export_booked_at" TIMESTAMP(3),
ADD COLUMN     "export_booked_account" TEXT,
ADD COLUMN     "export_reversed_at" TIMESTAMP(3);
