-- AUT-4512: order a missing part for a customer at the parts counter.
CREATE TYPE "SalesPartCancelDecision" AS ENUM ('CANCEL_ORDER', 'KEEP_STOCK', 'RETURN_TO_VENDOR');

ALTER TYPE "NotificationEventType" ADD VALUE 'SALES_ORDER_PICKUP_READY';

ALTER TABLE "sites" ADD COLUMN "parts_pickup_reminder_days" INTEGER NOT NULL DEFAULT 14;

ALTER TABLE "purchase_order_items"
  ADD COLUMN "sales_order_id" TEXT,
  ADD COLUMN "sales_order_item_id" TEXT,
  ADD COLUMN "sales_cancel_decision" "SalesPartCancelDecision",
  ADD COLUMN "sales_cancel_decided_at" TIMESTAMP(3);

CREATE INDEX "purchase_order_items_tenant_id_sales_order_id_idx" ON "purchase_order_items"("tenant_id", "sales_order_id");
CREATE INDEX "purchase_order_items_tenant_id_sales_order_item_id_idx" ON "purchase_order_items"("tenant_id", "sales_order_item_id");

-- Column list on SET NULL: tenant_id is required and stays.
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_tenant_id_sales_order_id_fkey" FOREIGN KEY ("tenant_id", "sales_order_id") REFERENCES "sales_orders"("tenant_id", "id") ON DELETE SET NULL ("sales_order_id") ON UPDATE CASCADE;
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_tenant_id_sales_order_item_id_fkey" FOREIGN KEY ("tenant_id", "sales_order_item_id") REFERENCES "sales_order_items"("tenant_id", "id") ON DELETE SET NULL ("sales_order_item_id") ON UPDATE CASCADE;
