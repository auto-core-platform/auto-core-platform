-- AUT-1828: optional bank details on a vendor (additive, nullable).
-- Rollback:
--   ALTER TABLE "vendors" DROP COLUMN "iban", DROP COLUMN "bic";
ALTER TABLE "vendors" ADD COLUMN "iban" TEXT, ADD COLUMN "bic" TEXT;
