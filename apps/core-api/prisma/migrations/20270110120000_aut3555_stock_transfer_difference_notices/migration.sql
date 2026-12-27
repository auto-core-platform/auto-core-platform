-- AUT-3555: notices for cancellation after approval, a reported difference and a receipt for a workshop order.
-- Expand-only: three new enum values.
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_CANCELLED';
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_DISCREPANCY';
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_RECEIVED';
