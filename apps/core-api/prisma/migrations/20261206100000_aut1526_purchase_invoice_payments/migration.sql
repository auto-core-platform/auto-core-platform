-- CreateTable
CREATE TABLE "purchase_invoice_payments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_invoice_id" TEXT NOT NULL,
    "paid_at" DATE NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "discount_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "recorded_by_user_id" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_user_id" TEXT,
    "cancel_reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_invoice_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoices_tenant_id_id_key" ON "purchase_invoices"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "purchase_invoice_payments_tenant_id_idx" ON "purchase_invoice_payments"("tenant_id");

-- CreateIndex
CREATE INDEX "purchase_invoice_payments_tenant_id_purchase_invoice_id_idx" ON "purchase_invoice_payments"("tenant_id", "purchase_invoice_id");

-- AddForeignKey
ALTER TABLE "purchase_invoice_payments" ADD CONSTRAINT "purchase_invoice_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_payments" ADD CONSTRAINT "purchase_invoice_payments_tenant_id_purchase_invoice_id_fkey" FOREIGN KEY ("tenant_id", "purchase_invoice_id") REFERENCES "purchase_invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_payments" ADD CONSTRAINT "purchase_invoice_payments_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_payments" ADD CONSTRAINT "purchase_invoice_payments_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
