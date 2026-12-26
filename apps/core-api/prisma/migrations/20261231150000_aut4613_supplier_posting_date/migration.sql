-- AUT-4613: own posting date of supplier bills and credits. Null on existing rows: read as the document date.
ALTER TABLE "purchase_invoices" ADD COLUMN "posting_date" DATE;
ALTER TABLE "vendor_credit_notes" ADD COLUMN "posting_date" DATE;
