-- AUT-1892: who accepted or rejected an online booking request (nullable; older and cron-expired rows stay empty).
ALTER TABLE "workshop_booking_requests" ADD COLUMN "decided_by_user_id" TEXT;

ALTER TABLE "workshop_booking_requests" ADD CONSTRAINT "workshop_booking_requests_decided_by_user_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
