-- AUT-1377: append-only attendance corrections (cancel rows and replacement rows point at the original).
ALTER TYPE "AttendanceEventSource" ADD VALUE IF NOT EXISTS 'CORRECTION';

ALTER TABLE "attendance_events"
ADD COLUMN "corrects_event_id" TEXT,
ADD COLUMN "voids_original" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "attendance_events_tenant_id_corrects_event_id_idx"
ON "attendance_events"("tenant_id", "corrects_event_id");

ALTER TABLE "attendance_events"
ADD CONSTRAINT "attendance_events_tenant_id_corrects_event_id_fkey"
FOREIGN KEY ("tenant_id", "corrects_event_id")
REFERENCES "attendance_events"("tenant_id", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;
