-- Expand-only (AUT-1629): explicit line position on sales order and invoice lines (existing rows keep 0, ordered by createdAt, id).
ALTER TABLE "sales_order_items" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "invoice_items" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
