-- AUT-3338: down payment invoices and the final invoice that deducts them.
CREATE TABLE "invoice_down_payments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "sales_order_id" TEXT,
    "workshop_order_id" TEXT,
    "vehicle_sale_id" TEXT,
    "settled_invoice_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_down_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_down_payments_one_source_check"
        CHECK (num_nonnulls("sales_order_id", "workshop_order_id", "vehicle_sale_id") = 1)
);

CREATE UNIQUE INDEX "invoice_down_payments_tenant_id_id_key" ON "invoice_down_payments"("tenant_id", "id");
CREATE UNIQUE INDEX "invoice_down_payments_tenant_id_invoice_id_key" ON "invoice_down_payments"("tenant_id", "invoice_id");
CREATE INDEX "invoice_down_payments_tenant_id_sales_order_id_idx" ON "invoice_down_payments"("tenant_id", "sales_order_id");
CREATE INDEX "invoice_down_payments_tenant_id_workshop_order_id_idx" ON "invoice_down_payments"("tenant_id", "workshop_order_id");
CREATE INDEX "invoice_down_payments_tenant_id_vehicle_sale_id_idx" ON "invoice_down_payments"("tenant_id", "vehicle_sale_id");
CREATE INDEX "invoice_down_payments_tenant_id_settled_invoice_id_idx" ON "invoice_down_payments"("tenant_id", "settled_invoice_id");

ALTER TABLE "invoice_down_payments" ADD CONSTRAINT "invoice_down_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_down_payments" ADD CONSTRAINT "invoice_down_payments_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_down_payments" ADD CONSTRAINT "invoice_down_payments_tenant_id_sales_order_id_fkey" FOREIGN KEY ("tenant_id", "sales_order_id") REFERENCES "sales_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_down_payments" ADD CONSTRAINT "invoice_down_payments_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_down_payments" ADD CONSTRAINT "invoice_down_payments_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_down_payments" ADD CONSTRAINT "invoice_down_payments_tenant_id_settled_invoice_id_fkey" FOREIGN KEY ("tenant_id", "settled_invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
