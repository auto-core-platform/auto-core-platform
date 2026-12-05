-- AUT-1155 (N1-5): expand-only. Two new notification event types for the online booking emails (ADR-0041 §8).
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ONLINE_BOOKING_ACCEPTED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'ONLINE_BOOKING_REJECTED';
