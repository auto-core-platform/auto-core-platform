-- AUT-1876: expand-only. Notification event type for the online booking confirmation code mail.
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ONLINE_BOOKING_OTP';
