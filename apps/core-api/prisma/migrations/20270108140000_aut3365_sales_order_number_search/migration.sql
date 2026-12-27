-- Expand-only (AUT-3365): sales order numbers without separators ("SO20260001" finds "SO-2026-0001").
ALTER TABLE "sales_orders"
ADD COLUMN "order_number_search" TEXT GENERATED ALWAYS AS (
  regexp_replace("order_number", '[^A-Za-z0-9]', '', 'g')
) STORED;

CREATE INDEX "sales_orders_order_number_search_trgm_idx" ON "sales_orders" USING GIN ("order_number_search" gin_trgm_ops);
