-- Expand-only (AUT-1447): sku without separators for search ("of1007" finds "OF-1007-MAH").
ALTER TABLE "catalog_items"
ADD COLUMN "sku_search" TEXT GENERATED ALWAYS AS (
  regexp_replace("sku", '[^A-Za-z0-9]', '', 'g')
) STORED;

CREATE INDEX "catalog_items_sku_search_trgm_idx" ON "catalog_items" USING GIN ("sku_search" gin_trgm_ops);
