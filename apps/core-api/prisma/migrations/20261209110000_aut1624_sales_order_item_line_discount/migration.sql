-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "line_discount_type" "DiscountType",
ADD COLUMN     "line_discount_value" DECIMAL(10,2);
