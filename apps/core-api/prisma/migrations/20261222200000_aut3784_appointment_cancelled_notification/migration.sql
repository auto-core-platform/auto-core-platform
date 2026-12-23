-- AUT-3784: mail to the customer when an order from an online booking is cancelled. Expand-only.
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSHOP_APPOINTMENT_CANCELLED';
