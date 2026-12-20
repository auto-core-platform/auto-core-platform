-- AUT-2911: number of payments of a collective bank booking kept as one row.
-- Expand-only: one nullable column.
ALTER TABLE "bank_transactions" ADD COLUMN "collective_count" INTEGER;
