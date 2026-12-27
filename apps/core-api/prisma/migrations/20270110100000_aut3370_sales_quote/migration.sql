-- AUT-3370: a parts quote is a sales order in status QUOTE with a validity date.
ALTER TYPE "SalesOrderStatus" ADD VALUE IF NOT EXISTS 'QUOTE' BEFORE 'DRAFT';
ALTER TYPE "SalesOrderStatus" ADD VALUE IF NOT EXISTS 'QUOTE_REJECTED';

ALTER TABLE "sales_orders" ADD COLUMN "quote_valid_until" DATE;
