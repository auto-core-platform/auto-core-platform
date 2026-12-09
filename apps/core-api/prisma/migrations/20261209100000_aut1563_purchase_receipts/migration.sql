-- AUT-1563: goods receipt document per receipt (delivery note number, delivery date, note, user).
CREATE TABLE "purchase_receipts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "delivery_note_number" VARCHAR(100),
    "received_on" DATE NOT NULL,
    "note" VARCHAR(500),
    "received_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_receipt_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "receipt_id" TEXT NOT NULL,
    "purchase_order_item_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,

    CONSTRAINT "purchase_receipt_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_orders_tenant_id_id_key" ON "purchase_orders"("tenant_id", "id");
CREATE UNIQUE INDEX "purchase_receipts_tenant_id_id_key" ON "purchase_receipts"("tenant_id", "id");
CREATE INDEX "purchase_receipts_tenant_id_purchase_order_id_createdAt_idx" ON "purchase_receipts"("tenant_id", "purchase_order_id", "createdAt");
CREATE INDEX "purchase_receipt_lines_tenant_id_receipt_id_idx" ON "purchase_receipt_lines"("tenant_id", "receipt_id");
CREATE INDEX "purchase_receipt_lines_tenant_id_purchase_order_item_id_idx" ON "purchase_receipt_lines"("tenant_id", "purchase_order_item_id");

ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_tenant_id_purchase_order_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_received_by_user_id_fkey" FOREIGN KEY ("received_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_tenant_id_receipt_id_fkey" FOREIGN KEY ("tenant_id", "receipt_id") REFERENCES "purchase_receipts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_tenant_id_purchase_order_item_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_item_id") REFERENCES "purchase_order_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
