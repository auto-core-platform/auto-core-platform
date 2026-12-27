-- AUT-3265: marks the line that rounds a bill to the total on the paper document.
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "is_rounding" BOOLEAN NOT NULL DEFAULT false;
