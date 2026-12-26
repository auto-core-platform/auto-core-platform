-- CreateEnum
CREATE TYPE "InvoiceTaxCase" AS ENUM ('DOMESTIC', 'IC_SUPPLY', 'REVERSE_CHARGE', 'EXPORT', 'THIRD_COUNTRY_SERVICE');

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "tax_case" "InvoiceTaxCase" NOT NULL DEFAULT 'DOMESTIC',
ADD COLUMN     "tax_case_evidence" JSONB;

-- AlterTable
ALTER TABLE "vehicle_sales" ADD COLUMN     "tax_case" "InvoiceTaxCase" NOT NULL DEFAULT 'DOMESTIC',
ADD COLUMN     "tax_case_evidence" JSONB;
