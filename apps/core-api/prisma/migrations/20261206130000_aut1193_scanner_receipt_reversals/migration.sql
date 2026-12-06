-- CreateIndex
CREATE UNIQUE INDEX "scanner_receipts_tenant_id_id_key" ON "scanner_receipts"("tenant_id", "id");

-- CreateTable
CREATE TABLE "scanner_receipt_reversals" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "scanner_receipt_id" TEXT NOT NULL,
    "ledger_transaction_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_receipt_reversals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scanner_receipt_reversals_tenant_id_scanner_receipt_id_idx" ON "scanner_receipt_reversals"("tenant_id", "scanner_receipt_id");

-- AddForeignKey
ALTER TABLE "scanner_receipt_reversals" ADD CONSTRAINT "scanner_receipt_reversals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_receipt_reversals" ADD CONSTRAINT "scanner_receipt_reversals_tenant_id_scanner_receipt_id_fkey" FOREIGN KEY ("tenant_id", "scanner_receipt_id") REFERENCES "scanner_receipts"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
