-- Expand-only (AUT-3272): numbers without separators for the incoming bill search ("BO4711" finds "BO-4711").
-- The space keeps a term from matching across the bill number and the internal number.
ALTER TABLE "purchase_invoices"
ADD COLUMN "number_search" TEXT GENERATED ALWAYS AS (
  regexp_replace("vendor_invoice_number", '[^A-Za-z0-9]', '', 'g') || ' ' ||
  regexp_replace(coalesce("invoice_number", ''), '[^A-Za-z0-9]', '', 'g')
) STORED;

ALTER TABLE "purchase_orders"
ADD COLUMN "order_number_search" TEXT GENERATED ALWAYS AS (
  regexp_replace("order_number", '[^A-Za-z0-9]', '', 'g')
) STORED;

CREATE INDEX "purchase_invoices_number_search_trgm_idx" ON "purchase_invoices" USING GIN ("number_search" gin_trgm_ops);
CREATE INDEX "purchase_orders_order_number_search_trgm_idx" ON "purchase_orders" USING GIN ("order_number_search" gin_trgm_ops);
CREATE INDEX "purchase_invoice_lines_description_trgm_idx" ON "purchase_invoice_lines" USING GIN ("description" gin_trgm_ops);
