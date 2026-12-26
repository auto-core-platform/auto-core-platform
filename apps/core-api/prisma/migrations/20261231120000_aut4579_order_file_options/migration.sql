-- AUT-4579: file counter, short order number, brand prefix and back order of the order files.
ALTER TABLE "vendor_order_settings"
  ADD COLUMN "brand_prefix" TEXT,
  ADD COLUMN "short_number_from" INTEGER,
  ADD COLUMN "short_number_to" INTEGER,
  ADD COLUMN "last_short_number" INTEGER,
  ADD COLUMN "last_file_counter" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "purchase_order_files"
  ADD COLUMN "file_counter" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "short_number" INTEGER;

ALTER TABLE "purchase_orders" ADD COLUMN "back_order_allowed" BOOLEAN NOT NULL DEFAULT true;
