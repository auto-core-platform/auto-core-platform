-- AUT-3337: invoice recipient of a sales order. Expand-only; NULL means the ordering customer pays.
ALTER TABLE "sales_orders" ADD COLUMN "bill_to_customer_id" TEXT;

CREATE INDEX "sales_orders_tenant_id_bill_to_customer_id_idx" ON "sales_orders"("tenant_id", "bill_to_customer_id");

ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_tenant_id_bill_to_customer_id_fkey" FOREIGN KEY ("tenant_id", "bill_to_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
