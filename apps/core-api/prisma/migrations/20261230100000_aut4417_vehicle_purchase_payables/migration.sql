-- AUT-4417: payables of received vehicle purchases, their payments and the offset method.
-- Expand-only: new enum, enum value, table and nullable columns. No backfill: purchases received before
-- this change may already be paid outside ACP, so they get no payable.

-- CreateEnum
CREATE TYPE "VehiclePurchasePaymentMethod" AS ENUM ('BANK_TRANSFER', 'CASH', 'OFFSET');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'PURCHASE_OFFSET';

-- AlterTable
ALTER TABLE "vehicle_purchases" ADD COLUMN     "contract_content_type" TEXT,
ADD COLUMN     "contract_filename" TEXT,
ADD COLUMN     "contract_size_bytes" INTEGER,
ADD COLUMN     "contract_storage_bucket" TEXT,
ADD COLUMN     "contract_storage_key" TEXT,
ADD COLUMN     "contract_uploaded_at" TIMESTAMP(3),
ADD COLUMN     "export_booked_at" TIMESTAMP(3),
ADD COLUMN     "export_reversed_at" TIMESTAMP(3),
ADD COLUMN     "payable_cancelled_at" TIMESTAMP(3),
ADD COLUMN     "payable_due_date" DATE;

-- CreateTable
CREATE TABLE "vehicle_purchase_payments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_purchase_id" TEXT NOT NULL,
    "paid_at" DATE NOT NULL,
    "method" "VehiclePurchasePaymentMethod" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "receipt_number" TEXT,
    "note" TEXT,
    "invoice_payment_id" TEXT,
    "recorded_by_user_id" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_user_id" TEXT,
    "cancel_reason" TEXT,
    "export_booked_at" TIMESTAMP(3),
    "export_reversed_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_purchase_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_purchase_payments_tenant_id_idx" ON "vehicle_purchase_payments"("tenant_id");

-- CreateIndex
CREATE INDEX "vehicle_purchase_payments_tenant_id_vehicle_purchase_id_idx" ON "vehicle_purchase_payments"("tenant_id", "vehicle_purchase_id");

-- CreateIndex
CREATE INDEX "vehicle_purchase_payments_tenant_id_invoice_payment_id_idx" ON "vehicle_purchase_payments"("tenant_id", "invoice_payment_id");

-- AddForeignKey
ALTER TABLE "vehicle_purchase_payments" ADD CONSTRAINT "vehicle_purchase_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_payments" ADD CONSTRAINT "vehicle_purchase_payments_tenant_id_vehicle_purchase_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_payments" ADD CONSTRAINT "vehicle_purchase_payments_tenant_id_invoice_payment_id_fkey" FOREIGN KEY ("tenant_id", "invoice_payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_payments" ADD CONSTRAINT "vehicle_purchase_payments_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_purchase_payments" ADD CONSTRAINT "vehicle_purchase_payments_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

