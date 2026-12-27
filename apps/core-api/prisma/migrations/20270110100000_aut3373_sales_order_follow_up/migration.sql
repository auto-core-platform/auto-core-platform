-- AUT-3373: a partial delivery moves the undelivered quantities into a linked follow-up order.
ALTER TABLE "sales_orders" ADD COLUMN "follow_up_of_id" TEXT;

CREATE INDEX "sales_orders_tenant_id_follow_up_of_id_idx" ON "sales_orders"("tenant_id", "follow_up_of_id");

ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_tenant_id_follow_up_of_id_fkey" FOREIGN KEY ("tenant_id", "follow_up_of_id") REFERENCES "sales_orders"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
