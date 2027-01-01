-- AUT-4908: index of the linked line foreign key; one statement per file (no transaction).
CREATE INDEX CONCURRENTLY "sales_order_items_tenant_id_linked_line_id_idx" ON "sales_order_items"("tenant_id", "linked_line_id");
