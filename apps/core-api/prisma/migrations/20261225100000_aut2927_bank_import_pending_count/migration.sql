-- AUT-2927: pending entries (PDNG) skipped on a camt.053 import.
ALTER TABLE "bank_statement_imports"
ADD COLUMN "skipped_pending_count" INTEGER NOT NULL DEFAULT 0;
