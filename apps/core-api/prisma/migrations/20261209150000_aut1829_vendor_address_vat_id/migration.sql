-- AUT-1829: vendors keep their address, country and VAT ID (additive, all nullable).
-- Rollback:
--   ALTER TABLE vendors DROP COLUMN address_street, DROP COLUMN address_zip, DROP COLUMN address_city,
--     DROP COLUMN address_country, DROP COLUMN vat_id;
ALTER TABLE "vendors" ADD COLUMN "address_street" TEXT;
ALTER TABLE "vendors" ADD COLUMN "address_zip" TEXT;
ALTER TABLE "vendors" ADD COLUMN "address_city" TEXT;
ALTER TABLE "vendors" ADD COLUMN "address_country" VARCHAR(2);
ALTER TABLE "vendors" ADD COLUMN "vat_id" TEXT;
