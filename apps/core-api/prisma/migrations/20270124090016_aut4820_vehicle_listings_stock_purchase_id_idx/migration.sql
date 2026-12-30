-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "vehicle_listings_tenant_id_stock_purchase_id_idx" ON "vehicle_listings"("tenant_id", "stock_purchase_id");
