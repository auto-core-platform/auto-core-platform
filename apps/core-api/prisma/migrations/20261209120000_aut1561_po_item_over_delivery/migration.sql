-- AUT-1561: over-delivery on a purchase order line (accepted into the order quantity / returned to the vendor)
ALTER TABLE "purchase_order_items"
  ADD COLUMN "quantity_over_accepted" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "quantity_rejected" DECIMAL(10,3) NOT NULL DEFAULT 0;
