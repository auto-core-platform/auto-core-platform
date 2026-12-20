-- AUT-2914: a bank debit can settle an incoming bill. Expand-only: two columns, one FK, one index.
ALTER TABLE "purchase_invoice_payments"
    ADD COLUMN "bank_transaction_id" TEXT,
    ADD COLUMN "bank_linked_existing" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "purchase_invoice_payments"
    ADD CONSTRAINT "purchase_invoice_payments_tenant_id_bank_transaction_id_fkey"
    FOREIGN KEY ("tenant_id", "bank_transaction_id") REFERENCES "bank_transactions"("tenant_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "purchase_invoice_payments_tenant_id_bank_transaction_id_idx"
    ON "purchase_invoice_payments"("tenant_id", "bank_transaction_id");
