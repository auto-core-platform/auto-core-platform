-- AUT-4595: goods receipt without a purchase order
ALTER TABLE "purchase_orders" ADD COLUMN "without_order" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "purchase_order_items" ADD COLUMN "price_missing_at_receipt" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "purchase_order_items" ADD COLUMN "cost_estimated" BOOLEAN NOT NULL DEFAULT false;
