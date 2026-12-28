-- AUT-3885 (ADR-0025 §7): the advisor's answer "was the customer in the shop for this order?". Expand-only.
CREATE TYPE "WorkshopIntakeChannel" AS ENUM ('IN_PERSON', 'REMOTE_ONLY');

ALTER TABLE "workshop_orders" ADD COLUMN "intake_channel" "WorkshopIntakeChannel";
