-- AUT-2912: returned direct debits (camt.053 RvslInd) stay open work instead of being ignored.
-- Expand-only: two additive columns, no backfill (earlier skipped debits cannot be told apart).
ALTER TABLE "bank_transactions" ADD COLUMN "is_return_debit" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "bank_transactions" ADD COLUMN "returns_transaction_id" TEXT;
