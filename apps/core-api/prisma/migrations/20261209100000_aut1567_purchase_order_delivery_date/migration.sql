-- AUT-1567: expected delivery date and sent timestamp on purchase orders (tenant-scoped table, no new RLS needed).
ALTER TABLE "purchase_orders" ADD COLUMN "expected_delivery_date" DATE,
ADD COLUMN "sent_at" TIMESTAMP(3);

CREATE INDEX "purchase_orders_open_delivery_idx" ON "purchase_orders"("tenant_id", "site_id", "status", "expected_delivery_date");
