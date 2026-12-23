CREATE TYPE "LaborStandardTimeSource" AS ENUM ('VEHICLE', 'GENERAL', 'CHOSEN');

ALTER TABLE "workshop_task_line_items"
  ADD COLUMN "standard_time_source" "LaborStandardTimeSource";
