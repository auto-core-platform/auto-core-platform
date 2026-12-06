-- CreateTable
CREATE TABLE "scanner_receipts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "scanner_installation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "purchase_order_item_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "target_location_id" TEXT NOT NULL,
    "unit_cost" DECIMAL(10,2) NOT NULL,
    "ledger_transaction_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scanner_receipts_tenant_id_purchase_order_item_id_idx" ON "scanner_receipts"("tenant_id", "purchase_order_item_id");

-- CreateIndex
CREATE INDEX "scanner_receipts_tenant_id_scanner_installation_id_idx" ON "scanner_receipts"("tenant_id", "scanner_installation_id");

-- AddForeignKey
ALTER TABLE "scanner_receipts" ADD CONSTRAINT "scanner_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_receipts" ADD CONSTRAINT "scanner_receipts_tenant_id_scanner_installation_id_fkey" FOREIGN KEY ("tenant_id", "scanner_installation_id") REFERENCES "scanner_installations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_receipts" ADD CONSTRAINT "scanner_receipts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_receipts" ADD CONSTRAINT "scanner_receipts_tenant_id_purchase_order_item_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_item_id") REFERENCES "purchase_order_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
