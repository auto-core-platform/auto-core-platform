-- AUT-3381: fixed parts discount of a customer (ADR-0056 step 4).
ALTER TYPE "PriceSource" ADD VALUE IF NOT EXISTS 'CUSTOMER_DISCOUNT';

ALTER TABLE "customers" ADD COLUMN "parts_discount_percent" DECIMAL(5,2);

ALTER TABLE "customers" ADD CONSTRAINT "customers_parts_discount_percent_check"
  CHECK ("parts_discount_percent" IS NULL OR ("parts_discount_percent" >= 0 AND "parts_discount_percent" <= 100));
