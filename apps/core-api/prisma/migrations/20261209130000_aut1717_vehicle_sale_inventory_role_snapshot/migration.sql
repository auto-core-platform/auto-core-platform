-- Expand-only (AUT-1717): stock role of the vehicle at invoicing.
ALTER TABLE "vehicle_sales" ADD COLUMN "inventory_role_snapshot" "VehicleInventoryRole";

-- Backfill: only USED vehicles could be invoiced before this column existed, so every INVOICED sale was USED.
UPDATE "vehicle_sales" SET "inventory_role_snapshot" = 'USED' WHERE "status" = 'INVOICED' AND "inventory_role_snapshot" IS NULL;
