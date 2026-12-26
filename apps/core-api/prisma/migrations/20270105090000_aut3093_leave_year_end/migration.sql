-- AUT-3093: year-end carry-over, strikes and reminders for leave. Expand-only.

-- CreateTable
CREATE TABLE "employee_leave_carryovers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "source_minutes" INTEGER NOT NULL,
    "lots" JSONB NOT NULL,
    "confirmed_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_leave_carryovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_leave_forfeitures" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "origin_year" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reverted_at" TIMESTAMP(3),
    "reverted_by_user_id" TEXT,

    CONSTRAINT "employee_leave_forfeitures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_leave_reminders" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "expires_on" DATE,
    "sent_by_user_id" TEXT,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_leave_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_leave_carryovers_tenant_id_idx" ON "employee_leave_carryovers"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_carryovers_tenant_id_id_key" ON "employee_leave_carryovers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_carryovers_tenant_id_employee_id_year_key" ON "employee_leave_carryovers"("tenant_id", "employee_id", "year");

-- CreateIndex
CREATE INDEX "employee_leave_forfeitures_tenant_id_employee_id_year_idx" ON "employee_leave_forfeitures"("tenant_id", "employee_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_forfeitures_tenant_id_id_key" ON "employee_leave_forfeitures"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "employee_leave_reminders_tenant_id_employee_id_year_idx" ON "employee_leave_reminders"("tenant_id", "employee_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "employee_leave_reminders_tenant_id_id_key" ON "employee_leave_reminders"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "employee_leave_carryovers" ADD CONSTRAINT "employee_leave_carryovers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_carryovers" ADD CONSTRAINT "employee_leave_carryovers_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_forfeitures" ADD CONSTRAINT "employee_leave_forfeitures_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_forfeitures" ADD CONSTRAINT "employee_leave_forfeitures_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_reminders" ADD CONSTRAINT "employee_leave_reminders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_leave_reminders" ADD CONSTRAINT "employee_leave_reminders_tenant_id_employee_id_fkey" FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

