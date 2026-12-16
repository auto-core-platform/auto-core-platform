-- AUT-2713: expand-only; the order a booking request was added to.
ALTER TABLE "workshop_booking_requests" ADD COLUMN "attached_order_id" TEXT;
CREATE INDEX "workshop_booking_requests_attached_order_id_idx" ON "workshop_booking_requests"("attached_order_id");
ALTER TABLE "workshop_booking_requests" ADD CONSTRAINT "workshop_booking_requests_attached_order_id_fkey" FOREIGN KEY ("attached_order_id") REFERENCES "workshop_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
