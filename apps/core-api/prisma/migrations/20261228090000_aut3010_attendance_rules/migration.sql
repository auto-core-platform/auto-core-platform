-- AUT-3010: working time hint limits per tenant and the youth profile marker per employee. Expand-only.

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "attendance_rules" JSONB;

-- AlterTable
ALTER TABLE "employees" ADD COLUMN "youth_until" DATE;
