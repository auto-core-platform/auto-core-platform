-- Expand-only (AUT-1537): nullable payment terms on vendors.
ALTER TABLE "vendors"
ADD COLUMN "payment_term_days" INTEGER,
ADD COLUMN "skonto_days" INTEGER,
ADD COLUMN "skonto_percent" DECIMAL(5,2);
