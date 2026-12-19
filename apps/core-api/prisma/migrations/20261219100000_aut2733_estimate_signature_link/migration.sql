-- AUT-2733: outbox event type of the autosign signing-link email for an estimate. Expand-only.
ALTER TYPE "NotificationEventType" ADD VALUE 'CUSTOMER_ESTIMATE_SIGNATURE_LINK';
