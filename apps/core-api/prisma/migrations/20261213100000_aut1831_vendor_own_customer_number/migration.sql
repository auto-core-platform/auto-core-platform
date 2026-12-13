-- AUT-1831: our own customer number at the supplier (additive, nullable).
-- Rollback:
--   ALTER TABLE vendors DROP COLUMN own_customer_number;
ALTER TABLE "vendors" ADD COLUMN "own_customer_number" TEXT;
