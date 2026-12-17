-- AUT-2575: a sent purchase order is cancelled with a reason, never deleted. Expand-only.
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'CANCELLED';
ALTER TABLE "purchase_orders" ADD COLUMN "cancelled_at" TIMESTAMP(3);
ALTER TABLE "purchase_orders" ADD COLUMN "cancel_reason" TEXT;
