-- AUT-4594: supplier bill for more than was delivered; per line the choice made at posting.
CREATE TYPE "PurchaseShortageChoice" AS ENUM ('GOODS_FOLLOW', 'COMPLAINT');
CREATE TYPE "PurchasePriceChoice" AS ENUM ('ACCEPTED', 'COMPLAINT');

ALTER TABLE "purchase_invoice_lines"
  ADD COLUMN "shortage_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "shortage_choice" "PurchaseShortageChoice",
  ADD COLUMN "price_choice" "PurchasePriceChoice",
  ADD COLUMN "complaint_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "cancelled_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "released_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "expected_credit" DECIMAL(10,2) NOT NULL DEFAULT 0;

CREATE INDEX "purchase_invoice_lines_tenant_id_purchase_order_item_id_idx"
  ON "purchase_invoice_lines" ("tenant_id", "purchase_order_item_id");
