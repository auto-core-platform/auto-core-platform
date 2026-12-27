-- AUT-3604: which purchase wrote an inspection record, so cancelling the purchase can remove it again.
ALTER TABLE "vehicle_inspection_records" ADD COLUMN "vehicle_purchase_id" TEXT;

CREATE INDEX "idx_vehicle_inspection_records_purchase" ON "vehicle_inspection_records" ("tenant_id", "vehicle_purchase_id");
