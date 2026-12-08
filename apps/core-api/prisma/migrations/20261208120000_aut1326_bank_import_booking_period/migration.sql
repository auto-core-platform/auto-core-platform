-- AUT-1326: booking period per statement import (history, gap hint) + per-account list index.
ALTER TABLE "bank_statement_imports" ADD COLUMN "booking_from" DATE;
ALTER TABLE "bank_statement_imports" ADD COLUMN "booking_to" DATE;

-- Backfill existing imports from the transactions they stored.
UPDATE "bank_statement_imports" i
SET "booking_from" = t.min_date, "booking_to" = t.max_date
FROM (
  SELECT "tenant_id", "import_id", MIN("booking_date") AS min_date, MAX("booking_date") AS max_date
  FROM "bank_transactions"
  GROUP BY "tenant_id", "import_id"
) t
WHERE t."tenant_id" = i."tenant_id" AND t."import_id" = i."id";

CREATE INDEX "bank_statement_imports_tenant_id_receiving_iban_createdAt_idx"
  ON "bank_statement_imports" ("tenant_id", "receiving_iban", "createdAt");
