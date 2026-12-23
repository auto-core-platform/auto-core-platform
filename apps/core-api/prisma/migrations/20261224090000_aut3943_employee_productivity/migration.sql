-- AUT-3943: effective-dated productive share per employee, so role changes leave closed periods unchanged.

CREATE TABLE "employee_productivity" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "effective_from" DATE NOT NULL,
    "role" "EmployeeRole" NOT NULL,
    "productive_percent" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_productivity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_productivity_percent_check" CHECK ("productive_percent" BETWEEN 0 AND 100)
);

CREATE UNIQUE INDEX "employee_productivity_tenant_id_id_key"
  ON "employee_productivity"("tenant_id", "id");
CREATE UNIQUE INDEX "employee_productivity_tenant_id_employee_id_effective_from_key"
  ON "employee_productivity"("tenant_id", "employee_id", "effective_from");
CREATE INDEX "employee_productivity_tenant_id_idx"
  ON "employee_productivity"("tenant_id");

ALTER TABLE "employee_productivity"
  ADD CONSTRAINT "employee_productivity_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "employee_productivity"
  ADD CONSTRAINT "employee_productivity_tenant_id_employee_id_fkey"
  FOREIGN KEY ("tenant_id", "employee_id") REFERENCES "employees"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
