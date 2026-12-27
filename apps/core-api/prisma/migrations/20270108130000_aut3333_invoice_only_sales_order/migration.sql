-- AUT-3333: an invoice without an order gets a hidden carrier sales order.
ALTER TABLE "sales_orders" ADD COLUMN "invoice_only" BOOLEAN NOT NULL DEFAULT false;
