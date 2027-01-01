-- AUT-4908: the sales order line an invoice line was billed from. Expand-only.
ALTER TABLE "invoice_items" ADD COLUMN "sales_order_item_id" TEXT;
