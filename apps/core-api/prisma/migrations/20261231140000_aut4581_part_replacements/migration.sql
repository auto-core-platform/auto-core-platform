-- AUT-4581: a supplier confirms or delivers another part number. The ordered line stays; replacement lines are
-- added next to it and linked here. Job and counter lines keep the ordered number for "B (ersetzt A)".
CREATE TYPE "PurchaseReplacementSource" AS ENUM ('SUPPLIER_CONFIRMATION', 'GOODS_RECEIPT', 'MANUAL');

ALTER TABLE "purchase_order_items" ADD COLUMN "quantity_replaced" DECIMAL(10,3) NOT NULL DEFAULT 0;

ALTER TABLE "workshop_task_line_items"
  ADD COLUMN "replaces_item_no" TEXT,
  ADD COLUMN "replacement_list_price" DECIMAL(10,2);

ALTER TABLE "sales_order_items"
  ADD COLUMN "replaces_item_no" TEXT,
  ADD COLUMN "replacement_list_price" DECIMAL(10,2);

CREATE TABLE "purchase_order_replacements" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "source" "PurchaseReplacementSource" NOT NULL,
    "created_by_user_id" TEXT,
    "undo_snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_order_replacements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_order_replacement_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "replacement_id" TEXT NOT NULL,
    "old_item_id" TEXT NOT NULL,
    "new_item_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,

    CONSTRAINT "purchase_order_replacement_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_order_replacements_tenant_id_id_key" ON "purchase_order_replacements"("tenant_id", "id");
CREATE INDEX "purchase_order_replacements_tenant_id_purchase_order_id_idx" ON "purchase_order_replacements"("tenant_id", "purchase_order_id");
CREATE INDEX "purchase_order_replacement_lines_tenant_id_replacement_id_idx" ON "purchase_order_replacement_lines"("tenant_id", "replacement_id");
CREATE INDEX "purchase_order_replacement_lines_tenant_id_old_item_id_idx" ON "purchase_order_replacement_lines"("tenant_id", "old_item_id");
CREATE INDEX "purchase_order_replacement_lines_tenant_id_new_item_id_idx" ON "purchase_order_replacement_lines"("tenant_id", "new_item_id");

ALTER TABLE "purchase_order_replacements" ADD CONSTRAINT "purchase_order_replacements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_replacements" ADD CONSTRAINT "purchase_order_replacements_tenant_id_purchase_order_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_replacements" ADD CONSTRAINT "purchase_order_replacements_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_order_replacement_lines" ADD CONSTRAINT "purchase_order_replacement_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_replacement_lines" ADD CONSTRAINT "purchase_order_replacement_lines_tenant_id_replacement_id_fkey" FOREIGN KEY ("tenant_id", "replacement_id") REFERENCES "purchase_order_replacements"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_replacement_lines" ADD CONSTRAINT "purchase_order_replacement_lines_tenant_id_old_item_id_fkey" FOREIGN KEY ("tenant_id", "old_item_id") REFERENCES "purchase_order_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_replacement_lines" ADD CONSTRAINT "purchase_order_replacement_lines_tenant_id_new_item_id_fkey" FOREIGN KEY ("tenant_id", "new_item_id") REFERENCES "purchase_order_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
