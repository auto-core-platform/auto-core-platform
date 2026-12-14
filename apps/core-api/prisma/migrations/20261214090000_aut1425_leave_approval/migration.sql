-- AUT-1425: optional approval step for self-booked leave.
ALTER TYPE "LeaveRequestStatus" ADD VALUE IF NOT EXISTS 'REQUESTED';
ALTER TYPE "LeaveRequestStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

ALTER TABLE "tenants" ADD COLUMN "leave_requires_approval" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "leave_requests"
  ADD COLUMN "reject_reason" TEXT,
  ADD COLUMN "decided_by_user_id" TEXT,
  ADD COLUMN "decided_at" TIMESTAMP(3);

CREATE INDEX "leave_requests_tenant_id_status_idx" ON "leave_requests"("tenant_id", "status");
