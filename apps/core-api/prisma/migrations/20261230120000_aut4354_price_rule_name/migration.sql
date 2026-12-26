-- AUT-4354: the line keeps the name of the rule that set its price.
ALTER TABLE "sales_order_items" ADD COLUMN "price_rule_name" TEXT;
ALTER TABLE "workshop_task_line_items" ADD COLUMN "price_rule_name" TEXT;
ALTER TABLE "invoice_items" ADD COLUMN "price_rule_name" TEXT;
