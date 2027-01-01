-- Expand-only (AUT-4910): the customer's order number on a sales order, as on a workshop order.
ALTER TABLE "sales_orders" ADD COLUMN "payer_order_number" VARCHAR(100);

CREATE INDEX "sales_orders_payer_order_number_trgm_idx" ON "sales_orders" USING GIN ("payer_order_number" gin_trgm_ops);
