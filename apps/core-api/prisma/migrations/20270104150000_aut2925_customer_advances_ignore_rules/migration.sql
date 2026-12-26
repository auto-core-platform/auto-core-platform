-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "customer_advance_id" TEXT;

-- AlterTable
ALTER TABLE "finance_settings" ADD COLUMN     "customer_advance_due_days" INTEGER NOT NULL DEFAULT 30;

-- AlterTable
ALTER TABLE "vendor_credit_notes" ADD COLUMN     "refunded_bank_transaction_id" TEXT;

-- CreateTable
CREATE TABLE "customer_advances" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "bank_transaction_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "remaining_amount" DECIMAL(12,2) NOT NULL,
    "received_on" DATE NOT NULL,
    "reference_text" TEXT,
    "created_by_user_id" TEXT,
    "paid_back_amount" DECIMAL(12,2),
    "paid_back_on" DATE,
    "paid_back_reference" VARCHAR(140),
    "reversed_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_ignore_rules" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "iban_fingerprint" TEXT NOT NULL,
    "iban_last4" TEXT,
    "is_credit" BOOLEAN NOT NULL,
    "counterparty_name" TEXT,
    "reason" VARCHAR(240) NOT NULL,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_ignore_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_advances_tenant_id_customer_id_idx" ON "customer_advances"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "customer_advances_tenant_id_bank_transaction_id_idx" ON "customer_advances"("tenant_id", "bank_transaction_id");

-- CreateIndex
CREATE INDEX "customer_advances_tenant_id_remaining_amount_idx" ON "customer_advances"("tenant_id", "remaining_amount");

-- CreateIndex
CREATE UNIQUE INDEX "customer_advances_tenant_id_id_key" ON "customer_advances"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_ignore_rules_tenant_id_id_key" ON "bank_ignore_rules"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_ignore_rules_tenant_id_legal_entity_id_iban_fingerprin_key" ON "bank_ignore_rules"("tenant_id", "legal_entity_id", "iban_fingerprint", "is_credit");

-- CreateIndex
CREATE INDEX "payments_tenant_id_customer_advance_id_idx" ON "payments"("tenant_id", "customer_advance_id");

-- CreateIndex
CREATE INDEX "vendor_credit_notes_tenant_id_refunded_bank_transaction_id_idx" ON "vendor_credit_notes"("tenant_id", "refunded_bank_transaction_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_customer_advance_id_fkey" FOREIGN KEY ("tenant_id", "customer_advance_id") REFERENCES "customer_advances"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_credit_notes" ADD CONSTRAINT "vendor_credit_notes_tenant_id_refunded_bank_transaction_id_fkey" FOREIGN KEY ("tenant_id", "refunded_bank_transaction_id") REFERENCES "bank_transactions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_advances" ADD CONSTRAINT "customer_advances_tenant_id_bank_transaction_id_fkey" FOREIGN KEY ("tenant_id", "bank_transaction_id") REFERENCES "bank_transactions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_ignore_rules" ADD CONSTRAINT "bank_ignore_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_ignore_rules" ADD CONSTRAINT "bank_ignore_rules_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

