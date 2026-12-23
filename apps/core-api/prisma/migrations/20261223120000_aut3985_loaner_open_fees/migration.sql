-- AUT-3985: keep the loaner cost of a return until it is billed or waived.
ALTER TABLE "loaner_bookings"
  ADD COLUMN "fee_quantity_days" INTEGER,
  ADD COLUMN "fee_unit_price_cents" INTEGER,
  ADD COLUMN "fee_cost_bearer" "CostBearer",
  ADD COLUMN "fee_line_item_id" TEXT,
  ADD COLUMN "fee_sales_order_id" TEXT,
  ADD COLUMN "fee_waived_at" TIMESTAMP(3),
  ADD COLUMN "fee_waived_reason" TEXT;

CREATE UNIQUE INDEX "loaner_bookings_tenant_id_fee_sales_order_id_key" ON "loaner_bookings"("tenant_id", "fee_sales_order_id");
CREATE INDEX "loaner_bookings_tenant_id_fee_line_item_id_idx" ON "loaner_bookings"("tenant_id", "fee_line_item_id");
CREATE UNIQUE INDEX "workshop_task_line_items_tenant_id_id_key" ON "workshop_task_line_items"("tenant_id", "id");

ALTER TABLE "loaner_bookings" ADD CONSTRAINT "loaner_bookings_tenant_id_fee_line_item_id_fkey" FOREIGN KEY ("tenant_id", "fee_line_item_id") REFERENCES "workshop_task_line_items"("tenant_id", "id") ON DELETE SET NULL ("fee_line_item_id") ON UPDATE CASCADE;
ALTER TABLE "loaner_bookings" ADD CONSTRAINT "loaner_bookings_tenant_id_fee_sales_order_id_fkey" FOREIGN KEY ("tenant_id", "fee_sales_order_id") REFERENCES "sales_orders"("tenant_id", "id") ON DELETE SET NULL ("fee_sales_order_id") ON UPDATE CASCADE;
