-- AUT-1938: priority an advisor sets on purpose; null = not set (no badge). Existing orders stay null.
CREATE TYPE "WorkshopOrderPriority" AS ENUM ('NORMAL', 'HIGH', 'URGENT');

ALTER TABLE "workshop_orders" ADD COLUMN "priority" "WorkshopOrderPriority";
