-- AUT-1153 (ADR-0041 §7, §8): accept or reject a held booking request. Expand-only.

-- CreateEnum
CREATE TYPE "WorkshopBookingRequestReason" AS ENUM ('NO_CAPACITY', 'SERVICE_NOT_OFFERED', 'CONTACT_US', 'OTHER', 'EXPIRED', 'ONLINE_BOOKING_DISABLED');

-- AlterTable
ALTER TABLE "workshop_booking_requests" ADD COLUMN     "decided_at" TIMESTAMP(3),
ADD COLUMN     "reason" "WorkshopBookingRequestReason";

-- AlterTable
ALTER TABLE "workshop_orders" ADD COLUMN     "online_booking_request_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "workshop_orders_tenant_id_online_booking_request_id_key" ON "workshop_orders"("tenant_id", "online_booking_request_id");

-- AddForeignKey
ALTER TABLE "workshop_orders" ADD CONSTRAINT "workshop_orders_tenant_id_online_booking_request_id_fkey" FOREIGN KEY ("tenant_id", "online_booking_request_id") REFERENCES "workshop_booking_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
