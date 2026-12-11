-- AUT-2078: tell the customer when the appointment moves. Expand-only: one enum value and one nullable column.
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSHOP_APPOINTMENT_RESCHEDULED';

ALTER TABLE "workshop_orders" ADD COLUMN "reschedule_notice_from_start_at" TIMESTAMP(3);
