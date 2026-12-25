-- AUT-4354: a discount changed on the draft keeps the order's discount it replaced, so it does not count as an order change.
ALTER TABLE "invoice_items" ADD COLUMN "discount_overridden" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "invoice_items" ADD COLUMN "order_discount_type" "DiscountType";
ALTER TABLE "invoice_items" ADD COLUMN "order_discount_value" DECIMAL(10,2);
