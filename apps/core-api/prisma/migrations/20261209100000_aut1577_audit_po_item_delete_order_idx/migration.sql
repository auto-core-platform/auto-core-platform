-- AUT-1577: the purchase order history finds removed lines through the order id in the DELETE snapshot.
-- Partial expression index, written the way Prisma's JSON path filter compiles
-- (`before #> ARRAY['purchase_order_id']`), so the lookup reads only those rows, not every audit row of the tenant.
CREATE INDEX "audit_logs_po_item_delete_order_idx"
  ON "audit_logs" ("tenant_id", (("before" #> ARRAY['purchase_order_id']::text[])))
  WHERE "entity_type" = 'PurchaseOrderItem' AND "action" = 'DELETE';
