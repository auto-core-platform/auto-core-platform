-- Expand-only (AUT-1534): gross total printed on the paper bill; null = not entered.
ALTER TABLE "purchase_invoices" ADD COLUMN "document_total" DECIMAL(10,2);
