-- Expand-only (AUT-1717): stock role of the vehicle at invoicing. Existing sales stay NULL (reported as unknown).
ALTER TABLE "vehicle_sales" ADD COLUMN "inventory_role_snapshot" "VehicleInventoryRole";
