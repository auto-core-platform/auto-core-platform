-- AUT-3093: schedule changes made after a year ended are applied when its rest is carried over. Expand-only.

-- AlterTable
ALTER TABLE "employee_leave_balances" ADD COLUMN "next_year_factor" DOUBLE PRECISION NOT NULL DEFAULT 1;
