-- AUT-2926: balances of imported bank statements. Nullable: earlier imports and files without balances.
ALTER TABLE "bank_statement_imports"
  ADD COLUMN "opening_balance" DECIMAL(14,2),
  ADD COLUMN "closing_balance" DECIMAL(14,2),
  ADD COLUMN "balance_difference" DECIMAL(14,2);
