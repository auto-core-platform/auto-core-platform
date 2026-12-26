-- AUT-4593: what happens to a part that is on order when its job is cancelled. Expand-only.

CREATE TYPE "PartCancelWish" AS ENUM ('CANCEL', 'NO_MATTER');
CREATE TYPE "PartCancelStatus" AS ENUM ('KEEP_STOCK', 'REASSIGNED', 'RETURN', 'REQUESTED', 'CONFIRMED', 'REJECTED');
CREATE TYPE "PartCancelMethod" AS ENUM ('EMAIL', 'TEXT', 'PHONE');

CREATE TABLE "purchase_line_cancellations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "purchase_order_item_id" TEXT,
    "part_label" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "wish" "PartCancelWish",
    "status" "PartCancelStatus",
    "received_at_request" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "method" "PartCancelMethod",
    "contact_name" TEXT,
    "requested_at" TIMESTAMP(3),
    "requested_by_user_id" TEXT,
    "answered_at" TIMESTAMP(3),
    "cost_amount" DECIMAL(10,2),
    "cost_note" TEXT,
    "closed_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_line_cancellations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_line_cancellations_tenant_id_id_key" ON "purchase_line_cancellations"("tenant_id", "id");
CREATE UNIQUE INDEX "purchase_line_cancellations_tenant_id_purchase_order_item_i_key" ON "purchase_line_cancellations"("tenant_id", "purchase_order_item_id");
CREATE INDEX "purchase_line_cancellations_tenant_id_purchase_order_id_idx" ON "purchase_line_cancellations"("tenant_id", "purchase_order_id");

ALTER TABLE "purchase_line_cancellations" ADD CONSTRAINT "purchase_line_cancellations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_line_cancellations" ADD CONSTRAINT "purchase_line_cancellations_tenant_id_purchase_order_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Column list on SET NULL: tenant_id is required and stays.
ALTER TABLE "purchase_line_cancellations" ADD CONSTRAINT "purchase_line_cancellations_tenant_id_purchase_order_item__fkey" FOREIGN KEY ("tenant_id", "purchase_order_item_id") REFERENCES "purchase_order_items"("tenant_id", "id") ON DELETE SET NULL ("purchase_order_item_id") ON UPDATE CASCADE;
