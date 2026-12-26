-- AUT-4601: open financing on a bought or traded-in car and the payment to the bank.
-- Expand-only: two new tables and one column with a default. No backfill: existing payments went to the seller.

-- AlterTable
ALTER TABLE "vehicle_purchase_payments" ADD COLUMN     "to_bank" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "vehicle_purchase_loans" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_purchase_id" TEXT NOT NULL,
    "bank" TEXT NOT NULL,
    "contract_number" TEXT NOT NULL,
    "amount" DECIMAL(12,2),
    "valid_until" DATE,
    "letter_bucket" TEXT,
    "letter_key" TEXT,
    "letter_filename" TEXT,
    "letter_content_type" TEXT,
    "papers_received_on" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_purchase_loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_purchase_loan_amounts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "loan_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "valid_until" DATE,
    "recorded_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_purchase_loan_amounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_purchase_loans_tenant_id_idx" ON "vehicle_purchase_loans"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_purchase_loans_tenant_id_vehicle_purchase_id_key" ON "vehicle_purchase_loans"("tenant_id", "vehicle_purchase_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_purchase_loans_tenant_id_id_key" ON "vehicle_purchase_loans"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "vehicle_purchase_loan_amounts_tenant_id_idx" ON "vehicle_purchase_loan_amounts"("tenant_id");

-- CreateIndex
CREATE INDEX "vehicle_purchase_loan_amounts_tenant_id_loan_id_idx" ON "vehicle_purchase_loan_amounts"("tenant_id", "loan_id");

-- AddForeignKey
ALTER TABLE "vehicle_purchase_loans" ADD CONSTRAINT "vehicle_purchase_loans_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_loans" ADD CONSTRAINT "vehicle_purchase_loans_tenant_id_vehicle_purchase_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_loan_amounts" ADD CONSTRAINT "vehicle_purchase_loan_amounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_loan_amounts" ADD CONSTRAINT "vehicle_purchase_loan_amounts_tenant_id_loan_id_fkey" FOREIGN KEY ("tenant_id", "loan_id") REFERENCES "vehicle_purchase_loans"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
