-- AUT-4534: goods of a counter delivery that came back before billing, and the link to their stock bookings.

-- AlterTable
ALTER TABLE "sales_delivery_stock_bookings" ADD COLUMN "return_id" TEXT;

-- CreateTable
CREATE TABLE "sales_delivery_returns" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_line_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "return_date" DATE NOT NULL,
    "returned_at" TIMESTAMP(3) NOT NULL,
    "returned_by_user_id" TEXT NOT NULL,
    "reason" VARCHAR(500),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_delivery_returns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sales_delivery_returns_tenant_id_delivery_line_id_idx" ON "sales_delivery_returns"("tenant_id", "delivery_line_id");

-- CreateIndex
CREATE INDEX "sales_delivery_returns_returned_by_user_id_idx" ON "sales_delivery_returns"("returned_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_returns_tenant_id_id_key" ON "sales_delivery_returns"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_returns_tenant_id_idempotency_key_key" ON "sales_delivery_returns"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "sales_delivery_stock_bookings_tenant_id_return_id_idx" ON "sales_delivery_stock_bookings"("tenant_id", "return_id");

-- AddForeignKey
ALTER TABLE "sales_delivery_stock_bookings" ADD CONSTRAINT "sales_delivery_stock_bookings_tenant_id_return_id_fkey" FOREIGN KEY ("tenant_id", "return_id") REFERENCES "sales_delivery_returns"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_returns" ADD CONSTRAINT "sales_delivery_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_returns" ADD CONSTRAINT "sales_delivery_returns_tenant_id_delivery_line_id_fkey" FOREIGN KEY ("tenant_id", "delivery_line_id") REFERENCES "sales_delivery_lines"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_returns" ADD CONSTRAINT "sales_delivery_returns_returned_by_user_id_fkey" FOREIGN KEY ("returned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
