-- AUT-4490: cash movements, the safe, payout ways and old-system documents. Expand-only.

CREATE TYPE "CashCounterparty" AS ENUM ('BANK', 'SAFE', 'REGISTER');

CREATE TYPE "PayoutWay" AS ENUM ('BANK_TRANSFER', 'CASH', 'CARD');

CREATE TYPE "CashSafeEntryKind" AS ENUM ('FROM_TILL', 'TO_TILL', 'TO_BANK', 'COUNT');

-- Frozen with the movement by guard_cash_movement as soon as it leaves DRAFT.
ALTER TABLE "cash_movements"
  ADD COLUMN "counterparty" "CashCounterparty",
  ADD COLUMN "transfer_group_id" TEXT,
  ADD COLUMN "approval_id" TEXT,
  ADD COLUMN "voucher_key" TEXT,
  ADD COLUMN "voucher_name" TEXT,
  ADD COLUMN "voucher_content_type" TEXT;

CREATE UNIQUE INDEX "cash_movements_tenant_id_approval_id_key" ON "cash_movements"("tenant_id", "approval_id");

-- NULL on payouts from before this change: shown as "not recorded".
ALTER TABLE "payments" ADD COLUMN "payout_way" "PayoutWay";

ALTER TABLE "legal_entities" ADD COLUMN "private_owner" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "cash_movement_lines"
  ADD COLUMN "vat_rate" DECIMAL(5,2),
  ADD COLUMN "accounting_credit_note_number" TEXT,
  ADD COLUMN "accounting_credit_note_date" DATE;

-- A payout for an old-system invoice names the credit note of accounting instead of the old invoice's date.
ALTER TABLE "cash_movement_lines" DROP CONSTRAINT "cash_movement_lines_reference_check";
ALTER TABLE "cash_movement_lines" ADD CONSTRAINT "cash_movement_lines_reference_check"
  CHECK (
    num_nonnulls("invoice_id", "credit_note_id", "deposit_reference_id") <= 1
    AND num_nonnulls("old_document_number", "old_document_customer_name") IN (0, 2)
    AND num_nonnulls("accounting_credit_note_number", "accounting_credit_note_date") IN (0, 2)
    AND ("old_document_number" IS NULL OR num_nonnulls("invoice_id", "credit_note_id", "deposit_reference_id") = 0)
    AND ("old_document_number" IS NULL OR num_nonnulls("old_document_date", "accounting_credit_note_number") >= 1)
    AND ("old_document_number" IS NOT NULL OR num_nonnulls("old_document_date", "accounting_credit_note_number") = 0)
  );

CREATE TABLE "cash_safe_entries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "kind" "CashSafeEntryKind" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "counted" DECIMAL(12,2),
    "note" TEXT,
    "movement_id" TEXT,
    "user_id" TEXT NOT NULL,
    "user_name" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_safe_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cash_safe_entries_tenant_id_idempotency_key_key" ON "cash_safe_entries"("tenant_id", "idempotency_key");
CREATE INDEX "cash_safe_entries_tenant_id_site_id_idx" ON "cash_safe_entries"("tenant_id", "site_id");

ALTER TABLE "cash_safe_entries" ADD CONSTRAINT "cash_safe_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_safe_entries" ADD CONSTRAINT "cash_safe_entries_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_safe_entries" ADD CONSTRAINT "cash_safe_entries_tenant_id_movement_id_fkey" FOREIGN KEY ("tenant_id", "movement_id") REFERENCES "cash_movements"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The safe book is append-only; purge and clean-db delete with the purge flag.
CREATE FUNCTION guard_cash_safe_entry()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('acp.allow_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'safe entries are never changed or deleted' USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "cash_safe_entries_guard"
BEFORE UPDATE OR DELETE ON "cash_safe_entries"
FOR EACH ROW
EXECUTE FUNCTION guard_cash_safe_entry();
