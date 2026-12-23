-- Expand-only (AUT-2782): the shortage queue reads the order history per article.
CREATE INDEX "purchase_order_items_tenant_id_catalog_item_id_idx" ON "purchase_order_items"("tenant_id", "catalog_item_id");
