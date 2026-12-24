-- AUT-3791: keep the requested start when staff accept a booking request with another time. Additive, nullable.
ALTER TABLE "workshop_booking_requests" ADD COLUMN "requested_start_at" TIMESTAMP(3);
