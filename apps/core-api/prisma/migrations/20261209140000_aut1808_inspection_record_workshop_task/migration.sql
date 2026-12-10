-- AUT-1808: a Pickerl record remembers the §57a workshop task it was captured for.
-- Rollback:
--   DROP INDEX "idx_vehicle_inspection_records_workshop_task";
--   ALTER TABLE "vehicle_inspection_records" DROP COLUMN "workshop_task_id";
ALTER TABLE "vehicle_inspection_records" ADD COLUMN "workshop_task_id" TEXT;
CREATE INDEX "idx_vehicle_inspection_records_workshop_task" ON "vehicle_inspection_records"("tenant_id", "workshop_task_id");
