-- AUT-4369: labor lines on sales orders (work without a vehicle).
ALTER TABLE "sales_order_items" ADD COLUMN "is_labor" BOOLEAN NOT NULL DEFAULT false;
