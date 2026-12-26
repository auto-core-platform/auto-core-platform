-- AUT-4550: registration fee and money paid for the customer (slice B3).
-- Expand-only: new enum values, a new enum, nullable columns and columns with a default. No backfill: no
-- existing document holds such money.

-- AlterEnum
ALTER TYPE "VehicleSaleLineType" ADD VALUE 'REGISTRATION_FEE';
ALTER TYPE "VehicleSaleLineTaxRule" ADD VALUE 'PASS_THROUGH';

-- CreateEnum
CREATE TYPE "InvoiceItemNonRevenue" AS ENUM ('PASS_THROUGH');

-- AlterTable
ALTER TABLE "vehicle_sale_lines" ADD COLUMN     "pass_through_reference" TEXT,
ADD COLUMN     "tax_confirmed_by" TEXT,
ADD COLUMN     "tax_confirmed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "non_revenue" "InvoiceItemNonRevenue";

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "non_revenue_total" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "credit_notes" ADD COLUMN     "non_revenue_total" DECIMAL(12,2) NOT NULL DEFAULT 0;
