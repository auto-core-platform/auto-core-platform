-- AUT-1670: context of a stock transfer request: note, needed-by date, workshop order.
ALTER TABLE "stock_transfers" ADD COLUMN "note" TEXT,
ADD COLUMN "needed_by" DATE,
ADD COLUMN "workshop_order_id" TEXT;

CREATE INDEX "stock_transfers_tenant_id_workshop_order_id_idx" ON "stock_transfers"("tenant_id", "workshop_order_id");

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
