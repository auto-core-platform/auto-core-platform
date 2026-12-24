-- AUT-3287: reverse and correct goods receipts.
ALTER TABLE "purchase_receipts"
  ADD COLUMN "reversed_at" TIMESTAMP(3),
  ADD COLUMN "reversed_by_user_id" TEXT,
  ADD COLUMN "reversal_reason" VARCHAR(500);

ALTER TABLE "purchase_receipt_lines"
  ADD COLUMN "ledger_transaction_id" TEXT,
  ADD COLUMN "quantity_over_accepted" DECIMAL(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN "quantity_rejected" DECIMAL(10,3) NOT NULL DEFAULT 0;

ALTER TABLE "purchase_receipts"
  ADD CONSTRAINT "purchase_receipts_reversed_by_user_id_fkey"
  FOREIGN KEY ("reversed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
