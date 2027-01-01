-- AUT-4893: the day a stock booking counts for in accounting. NULL = the day of "createdAt", as for all existing rows.
ALTER TABLE "inventory_transactions" ADD COLUMN "posting_date" DATE;
ALTER TABLE "inventory_counts" ADD COLUMN "posting_date" DATE;
