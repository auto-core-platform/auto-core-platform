-- AUT-4590: recall tasks and the one-time confirmation to bill recall work to the customer.
-- Expand-only, no backfill: existing tasks and orders stay as they are.

-- AlterTable
ALTER TABLE "workshop_tasks" ADD COLUMN     "from_recall" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "workshop_orders" ADD COLUMN     "recall_billing_confirmed_at" TIMESTAMP(3);
