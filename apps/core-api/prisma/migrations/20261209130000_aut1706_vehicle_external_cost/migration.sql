-- Expand-only (AUT-1706): external cost booked on a stock vehicle (kind, supplier, receipt, storno link).
CREATE TYPE "VehicleCostCategory" AS ENUM ('PAINT', 'TRANSPORT', 'INSPECTION', 'REPAIR', 'OTHER');
ALTER TABLE "vehicle_ledger_entries" ADD COLUMN "cost_category" "VehicleCostCategory";
ALTER TABLE "vehicle_ledger_entries" ADD COLUMN "supplier" TEXT;
ALTER TABLE "vehicle_ledger_entries" ADD COLUMN "document_reference" TEXT;
ALTER TABLE "vehicle_ledger_entries" ADD COLUMN "reversal_of_id" TEXT;
CREATE UNIQUE INDEX "vehicle_ledger_entries_tenant_id_reversal_of_id_key" ON "vehicle_ledger_entries"("tenant_id", "reversal_of_id");
