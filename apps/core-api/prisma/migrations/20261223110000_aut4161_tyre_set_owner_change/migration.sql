-- AUT-4161: history entry when a tyre set is reassigned to another customer. Expand-only.
ALTER TYPE "TyreSetEventType" ADD VALUE 'OWNER_CHANGED';

ALTER TABLE "tyre_set_events" ADD COLUMN "from_customer_id" TEXT,
ADD COLUMN "to_customer_id" TEXT;
