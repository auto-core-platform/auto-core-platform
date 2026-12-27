-- AUT-3264: purchase unit prices with 4 decimals ("EUR 3.40 per 100" = 0.034). Widening only: no stored value changes.
ALTER TABLE "catalog_items" ALTER COLUMN "cost_price" TYPE DECIMAL(12,4);
ALTER TABLE "catalog_price_histories" ALTER COLUMN "old_cost" TYPE DECIMAL(12,4), ALTER COLUMN "new_cost" TYPE DECIMAL(12,4);
ALTER TABLE "vendor_articles" ALTER COLUMN "last_cost" TYPE DECIMAL(12,4);
ALTER TABLE "purchase_order_items" ALTER COLUMN "unit_cost" TYPE DECIMAL(12,4);
ALTER TABLE "scanner_receipts" ALTER COLUMN "unit_cost" TYPE DECIMAL(12,4);
ALTER TABLE "purchase_invoice_lines" ALTER COLUMN "unit_price" TYPE DECIMAL(12,4);
ALTER TABLE "workshop_task_line_items" ALTER COLUMN "cost_price_est" TYPE DECIMAL(12,4);
ALTER TABLE "parts_reservations" ALTER COLUMN "tote_cost_basis" TYPE DECIMAL(12,4);
