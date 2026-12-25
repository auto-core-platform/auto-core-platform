-- AUT-2885: Store per-line reference tax rate (19% or 7%, default 19%) for IG/RC DATEV export while keeping tax_rate = 0.
ALTER TABLE "purchase_invoice_lines" ADD COLUMN "export_tax_rate" DECIMAL(5,2);
