-- AUT-4579: which supplier and brand a short order number was sent to, so it is never given out again.
ALTER TABLE "purchase_order_files"
  ADD COLUMN "vendor_id" TEXT,
  ADD COLUMN "brand_id" INTEGER;

CREATE INDEX "purchase_order_files_tenant_id_vendor_id_brand_id_short_num_idx"
  ON "purchase_order_files"("tenant_id", "vendor_id", "brand_id", "short_number");
