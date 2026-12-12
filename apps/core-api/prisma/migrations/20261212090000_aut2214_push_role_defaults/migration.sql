-- AUT-2214: tenant defaults per role for push events. Expand-only: one column with default, one new table.

-- AlterTable
ALTER TABLE "push_preferences" ADD COLUMN "customized" BOOLEAN NOT NULL DEFAULT false;

-- Rows that already carry a choice (events or quiet hours) keep winning over any later role default.
UPDATE "push_preferences" SET "customized" = true
WHERE cardinality("enabled_events") > 0 OR "quiet_start_min" IS NOT NULL;

-- CreateTable
CREATE TABLE "push_role_defaults" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "role" "EmployeeRole" NOT NULL,
    "enabled_events" "NotificationEventType"[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_role_defaults_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "push_role_defaults_tenant_id_role_key" ON "push_role_defaults"("tenant_id", "role");

-- AddForeignKey
ALTER TABLE "push_role_defaults" ADD CONSTRAINT "push_role_defaults_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
