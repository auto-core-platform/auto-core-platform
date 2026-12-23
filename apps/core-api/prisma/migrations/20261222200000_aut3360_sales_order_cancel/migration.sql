-- AUT-3360: a sales order without an invoice can be cancelled with a reason. Existing rows stay unchanged.
ALTER TYPE "SalesOrderStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

ALTER TABLE "sales_orders"
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMP(3);
