-- AUT-1313: flag MATCHED bank credits that still have an unallocated remainder, so the open list needs no aggregation.
-- Non-destructive: adds a column with default and an index, then backfills from settled bank-transfer payments.

ALTER TABLE "bank_transactions" ADD COLUMN "has_open_remainder" BOOLEAN NOT NULL DEFAULT false;

UPDATE "bank_transactions" AS bt
SET "has_open_remainder" = true
WHERE bt."status" = 'MATCHED'
  AND bt."amount" > (
    SELECT COALESCE(SUM(p."amount"), 0)
    FROM "payments" AS p
    WHERE p."tenant_id" = bt."tenant_id"
      AND p."bank_transaction_id" = bt."id"
      AND p."method" = 'BANK_TRANSFER'
      AND p."status" = 'SETTLED'
  );

CREATE INDEX "bank_transactions_tenant_id_has_open_remainder_booking_date_id_idx" ON "bank_transactions"("tenant_id", "has_open_remainder", "booking_date" DESC, "id" DESC);
