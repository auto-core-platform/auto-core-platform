-- AUT-3086: leave notification events and unread in-app leave notices for employees and managers.
ALTER TYPE "NotificationEventType" ADD VALUE 'LEAVE_REQUEST_CREATED';
ALTER TYPE "NotificationEventType" ADD VALUE 'LEAVE_REQUEST_DECIDED';
ALTER TYPE "NotificationEventType" ADD VALUE 'LEAVE_REQUEST_UPDATED';
ALTER TYPE "NotificationEventType" ADD VALUE 'LEAVE_REQUEST_CANCELLED';

CREATE TYPE "LeaveNoticeScope" AS ENUM ('EMPLOYEE', 'MANAGER');

CREATE TYPE "LeaveNoticeKind" AS ENUM (
  'APPROVED',
  'REJECTED',
  'UPDATED',
  'CANCELLED_BY_OFFICE',
  'CANCELLED_BY_EMPLOYEE'
);

CREATE TABLE "leave_notices" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "leave_request_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "scope" "LeaveNoticeScope" NOT NULL,
  "kind" "LeaveNoticeKind" NOT NULL,
  "start_on" DATE NOT NULL,
  "end_on" DATE NOT NULL,
  "reason" TEXT,
  "read_at" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "leave_notices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "leave_notices_tenant_id_id_key" ON "leave_notices"("tenant_id", "id");
CREATE INDEX "leave_notices_tenant_id_scope_read_at_idx" ON "leave_notices"("tenant_id", "scope", "read_at");
CREATE INDEX "leave_notices_tenant_id_employee_id_scope_read_at_idx" ON "leave_notices"("tenant_id", "employee_id", "scope", "read_at");

ALTER TABLE "leave_notices"
  ADD CONSTRAINT "leave_notices_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "leave_notices"
  ADD CONSTRAINT "leave_notices_tenant_id_leave_request_id_fkey"
  FOREIGN KEY ("tenant_id", "leave_request_id") REFERENCES "leave_requests"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "leave_notices"
  ADD CONSTRAINT "leave_notices_tenant_id_employee_id_fkey"
  FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
