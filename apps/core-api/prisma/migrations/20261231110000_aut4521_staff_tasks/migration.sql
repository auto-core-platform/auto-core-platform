-- AUT-4521: tasks and callbacks for colleagues. Expand-only: new enums and one new table.

-- CreateEnum
CREATE TYPE "StaffTaskKind" AS ENUM ('TASK', 'CALLBACK');

-- CreateEnum
CREATE TYPE "StaffTaskPriority" AS ENUM ('NORMAL', 'URGENT');

-- CreateEnum
CREATE TYPE "StaffTaskStatus" AS ENUM ('OPEN', 'DONE');

-- CreateEnum
CREATE TYPE "StaffTaskResult" AS ENUM ('REACHED', 'NOT_REACHED', 'DONE');

-- CreateTable
CREATE TABLE "staff_tasks" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "kind" "StaffTaskKind" NOT NULL DEFAULT 'TASK',
    "priority" "StaffTaskPriority" NOT NULL DEFAULT 'NORMAL',
    "status" "StaffTaskStatus" NOT NULL DEFAULT 'OPEN',
    "text" VARCHAR(500) NOT NULL,
    "due_on" DATE NOT NULL,
    "due_time" VARCHAR(5),
    "assignee_member_id" TEXT,
    "assignee_role" "TenantMemberRole",
    "unread_member_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "customer_id" TEXT,
    "vehicle_id" TEXT,
    "workshop_order_id" TEXT,
    "invoice_id" TEXT,
    "sales_order_id" TEXT,
    "vehicle_sale_id" TEXT,
    "result" "StaffTaskResult",
    "call_attempts" INTEGER NOT NULL DEFAULT 0,
    "last_attempt_at" TIMESTAMP(3),
    "created_by_member_id" TEXT,
    "completed_by_member_id" TEXT,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "staff_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_tasks_tenant_id_status_assignee_member_id_idx" ON "staff_tasks"("tenant_id", "status", "assignee_member_id");

-- CreateIndex
CREATE INDEX "staff_tasks_tenant_id_status_assignee_role_site_id_idx" ON "staff_tasks"("tenant_id", "status", "assignee_role", "site_id");

-- CreateIndex
CREATE INDEX "staff_tasks_tenant_id_customer_id_status_idx" ON "staff_tasks"("tenant_id", "customer_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "staff_tasks_tenant_id_id_key" ON "staff_tasks"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "staff_tasks" ADD CONSTRAINT "staff_tasks_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_tasks" ADD CONSTRAINT "staff_tasks_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_tasks" ADD CONSTRAINT "staff_tasks_tenant_id_assignee_member_id_fkey" FOREIGN KEY ("tenant_id", "assignee_member_id") REFERENCES "tenant_members"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_tasks" ADD CONSTRAINT "staff_tasks_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A task is always for a person or a role.
ALTER TABLE "staff_tasks" ADD CONSTRAINT "staff_tasks_assignee_check" CHECK ("assignee_member_id" IS NOT NULL OR "assignee_role" IS NOT NULL);
