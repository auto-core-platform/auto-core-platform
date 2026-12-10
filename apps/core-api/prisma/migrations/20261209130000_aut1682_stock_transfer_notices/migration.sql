-- AUT-1682: in-app notices for the other site of a stock transfer. Expand-only: four new enum values.
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_APPROVED';
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_REJECTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'STOCK_TRANSFER_SHIPPED';
