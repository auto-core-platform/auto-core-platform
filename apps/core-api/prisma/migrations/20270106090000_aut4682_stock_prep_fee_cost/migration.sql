-- AUT-4682: confirmed cost of a fee line on a stock preparation order.
ALTER TABLE "workshop_task_line_items" ADD COLUMN "stock_prep_cost" DECIMAL(10,2);
