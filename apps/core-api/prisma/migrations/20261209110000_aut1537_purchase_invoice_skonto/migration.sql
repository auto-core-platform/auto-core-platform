-- Expand-only (AUT-1537): Skonto snapshot on purchase invoices (null on existing rows = no Skonto).
ALTER TABLE "purchase_invoices"
ADD COLUMN "skonto_deadline" DATE,
ADD COLUMN "skonto_percent" DECIMAL(5,2);
