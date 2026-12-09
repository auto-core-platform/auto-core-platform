-- AlterEnum
ALTER TYPE "PurchaseInvoiceStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "purchase_invoices" ADD COLUMN "cancelled_at" TIMESTAMP(3),
ADD COLUMN "cancelled_by_user_id" TEXT,
ADD COLUMN "cancel_reason" TEXT;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
