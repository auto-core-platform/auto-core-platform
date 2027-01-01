-- AUT-4908: core charge and battery deposit lines on sales orders. Expand-only.
ALTER TABLE "sales_order_items"
  ADD COLUMN "line_kind" "InvoiceLineKind",
  ADD COLUMN "linked_line_id" TEXT,
  ADD COLUMN "core_charge_unit_net" DECIMAL(10,2),
  ADD COLUMN "core_charge_removed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "deposit_unit_net" DECIMAL(10,2),
  ADD COLUMN "returned_core_quantity" DECIMAL(10,3);

ALTER TABLE "sales_order_items"
  ADD CONSTRAINT "sales_order_items_tenant_id_linked_line_id_fkey"
  FOREIGN KEY ("tenant_id", "linked_line_id") REFERENCES "sales_order_items"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

