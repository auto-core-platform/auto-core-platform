-- AUT-4593: cancellation of a part that is already on order. Expand-only, no backfill.

-- CreateEnum
CREATE TYPE "PartCancellationStatus" AS ENUM ('OPEN', 'REQUESTED', 'CONFIRMED', 'REFUSED', 'KEEP_STOCK', 'RETURN_AFTER_ARRIVAL', 'REASSIGNED');

-- CreateEnum
CREATE TYPE "PartCancellationWish" AS ENUM ('CANCEL', 'ANY');

-- CreateEnum
CREATE TYPE "PartCancellationChannel" AS ENUM ('EMAIL', 'PORTAL', 'PHONE');

-- CreateTable
CREATE TABLE "part_cancellations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "purchase_order_item_id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "part_name" TEXT NOT NULL,
    "status" "PartCancellationStatus" NOT NULL DEFAULT 'OPEN',
    "wish" "PartCancellationWish",
    "quantity" DECIMAL(10,3),
    "channel" "PartCancellationChannel",
    "contact_name" TEXT,
    "requested_at" TIMESTAMP(3),
    "answered_at" TIMESTAMP(3),
    "cost_amount" DECIMAL(10,2),
    "cost_note" TEXT,
    "acknowledged_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "part_cancellations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "part_cancellations_tenant_id_purchase_order_id_idx" ON "part_cancellations"("tenant_id", "purchase_order_id");

-- CreateIndex
CREATE INDEX "part_cancellations_tenant_id_status_idx" ON "part_cancellations"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "part_cancellations_tenant_id_id_key" ON "part_cancellations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "part_cancellations_tenant_id_purchase_order_item_id_key" ON "part_cancellations"("tenant_id", "purchase_order_item_id");

-- AddForeignKey
ALTER TABLE "part_cancellations" ADD CONSTRAINT "part_cancellations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "part_cancellations" ADD CONSTRAINT "part_cancellations_tenant_id_purchase_order_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

