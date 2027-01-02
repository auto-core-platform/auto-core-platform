-- AUT-4237: write off uncollectable receivables with VAT correction. Expand-only.
ALTER TYPE "InvoiceWriteOffReason" ADD VALUE 'INSOLVENCY';
ALTER TYPE "InvoiceWriteOffReason" ADD VALUE 'SETTLEMENT_OR_JUDGEMENT';
ALTER TYPE "InvoiceWriteOffReason" ADD VALUE 'OWN_WAIVER';
ALTER TYPE "InvoiceWriteOffReason" ADD VALUE 'RECOVERY';

ALTER TABLE "invoice_write_offs"
  ALTER COLUMN "payment_id" DROP NOT NULL,
  ADD COLUMN "uncollectible_on" DATE,
  ADD COLUMN "fee_amount" DECIMAL(10,2),
  ADD COLUMN "evidence_file_name" TEXT,
  ADD COLUMN "evidence_mime_type" TEXT,
  ADD COLUMN "evidence_size_bytes" INTEGER,
  ADD COLUMN "evidence_bucket" TEXT,
  ADD COLUMN "evidence_key" TEXT;
