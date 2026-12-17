-- AUT-2544: expand-only; counts and warnings of entries the import skipped (0.00 EUR, booking date in the future).
ALTER TABLE "bank_statement_imports" ADD COLUMN "skipped_zero_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bank_statement_imports" ADD COLUMN "rejected_future_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bank_statement_imports" ADD COLUMN "warnings" JSONB NOT NULL DEFAULT '[]';
