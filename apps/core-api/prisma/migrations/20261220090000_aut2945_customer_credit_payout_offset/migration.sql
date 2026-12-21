-- AUT-2945: payout and offset of customer credit are payment rows (negative on the invoice the credit arose on),
-- so the derived balance stays the single source. Expand-only: two enum values, one nullable column, one index.
ALTER TYPE "PaymentMethod" ADD VALUE 'CREDIT_REFUND';
ALTER TYPE "PaymentMethod" ADD VALUE 'CREDIT_OFFSET';

ALTER TABLE "payments" ADD COLUMN "credit_offset_group_id" TEXT;

CREATE INDEX "payments_tenant_id_credit_offset_group_id_idx" ON "payments"("tenant_id", "credit_offset_group_id");
