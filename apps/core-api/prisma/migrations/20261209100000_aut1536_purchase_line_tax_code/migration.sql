-- CreateEnum
CREATE TYPE "PurchaseTaxCode" AS ENUM ('DOMESTIC', 'INTRA_COMMUNITY', 'REVERSE_CHARGE', 'THIRD_COUNTRY');

-- AlterTable
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "tax_code" "PurchaseTaxCode" NOT NULL DEFAULT 'DOMESTIC';
