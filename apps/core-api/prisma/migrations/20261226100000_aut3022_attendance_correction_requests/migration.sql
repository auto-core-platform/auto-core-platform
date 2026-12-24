-- AUT-3022: employee requests for wrong or forgotten punches, decided by an admin.
CREATE TYPE "AttendanceCorrectionRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "attendance_correction_requests" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "event_id" TEXT,
    "type" "AttendanceEventType" NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "status" "AttendanceCorrectionRequestStatus" NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMP(3),
    "decided_by_user_id" TEXT,
    "decision_note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_correction_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "attendance_correction_requests_tenant_id_id_key" ON "attendance_correction_requests"("tenant_id", "id");
CREATE INDEX "attendance_correction_requests_tenant_id_status_idx" ON "attendance_correction_requests"("tenant_id", "status");
CREATE INDEX "attendance_correction_requests_tenant_id_employee_id_create_idx" ON "attendance_correction_requests"("tenant_id", "employee_id", "createdAt");
CREATE INDEX "attendance_correction_requests_tenant_id_event_id_idx" ON "attendance_correction_requests"("tenant_id", "event_id");

ALTER TABLE "attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_tenant_id_employee_id_fkey"
  FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_tenant_id_event_id_fkey"
  FOREIGN KEY ("tenant_id", "event_id") REFERENCES "attendance_events"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
