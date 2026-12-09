-- AUT-1631: number prefixes carry a {YYYY} placeholder resolved at issue time.
-- Counters stay continuous, so no number is issued twice.
ALTER TABLE "finance_settings" ALTER COLUMN "sales_order_prefix" SET DEFAULT 'SO-{YYYY}-';
ALTER TABLE "finance_settings" ALTER COLUMN "vehicle_purchase_prefix" SET DEFAULT 'VP-{YYYY}-';
ALTER TABLE "finance_settings" ALTER COLUMN "vehicle_sale_prefix" SET DEFAULT 'VS-{YYYY}-';
ALTER TABLE "finance_settings" ALTER COLUMN "stock_transfer_prefix" SET DEFAULT 'TR-{YYYY}-';

UPDATE "finance_settings" SET "sales_order_prefix" = 'SO-{YYYY}-' WHERE "sales_order_prefix" ~ '^SO-[0-9]{4}-$';
UPDATE "finance_settings" SET "vehicle_purchase_prefix" = 'VP-{YYYY}-' WHERE "vehicle_purchase_prefix" ~ '^VP-[0-9]{4}-$';
UPDATE "finance_settings" SET "vehicle_sale_prefix" = 'VS-{YYYY}-' WHERE "vehicle_sale_prefix" ~ '^VS-[0-9]{4}-$';
UPDATE "finance_settings" SET "stock_transfer_prefix" = 'TR-{YYYY}-' WHERE "stock_transfer_prefix" ~ '^TR-[0-9]{4}-$';
