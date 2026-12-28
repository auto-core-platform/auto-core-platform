-- AUT-3803: acknowledgement mail for a verified online booking request.
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ONLINE_BOOKING_RECEIVED';
