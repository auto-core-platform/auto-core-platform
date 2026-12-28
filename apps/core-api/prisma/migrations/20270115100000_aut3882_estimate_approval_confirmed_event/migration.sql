-- AUT-3882: confirmation mail to the customer after an estimate approval.
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED';
