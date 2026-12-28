-- AUT-3756: tell the customer about a new pickup time. Expand-only: one enum value.
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSHOP_PICKUP_DELAYED';
