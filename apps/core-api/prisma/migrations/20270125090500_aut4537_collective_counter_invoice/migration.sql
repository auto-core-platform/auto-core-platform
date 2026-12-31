-- AUT-4537: collective invoice over counter deliveries: its origin, its idempotency key and the links between invoice
-- lines and delivery lines.

-- CreateEnum
CREATE TYPE "InvoiceOrigin" AS ENUM ('COLLECTIVE_COUNTER');

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN "origin" "InvoiceOrigin",
ADD COLUMN "idempotency_key" VARCHAR(128);

-- An invoice with an origin names its sources in the link table, never in the direct columns.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_collective_origin_no_source_check"
    CHECK ("origin" IS NULL OR num_nonnulls("sales_order_id", "workshop_order_id", "vehicle_sale_id", "vehicle_id") = 0);

-- CreateTable
CREATE TABLE "invoice_delivery_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "invoice_item_id" TEXT NOT NULL,
    "delivery_line_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "net_amount" DECIMAL(10,2) NOT NULL,
    "released_by_credit_note_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_delivery_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoice_delivery_lines_tenant_id_invoice_id_idx" ON "invoice_delivery_lines"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "invoice_delivery_lines_tenant_id_delivery_line_id_idx" ON "invoice_delivery_lines"("tenant_id", "delivery_line_id");

-- CreateIndex
CREATE INDEX "invoice_delivery_lines_tenant_id_released_by_credit_note_id_idx" ON "invoice_delivery_lines"("tenant_id", "released_by_credit_note_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_delivery_lines_tenant_id_id_key" ON "invoice_delivery_lines"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_delivery_lines_tenant_id_invoice_item_id_key" ON "invoice_delivery_lines"("tenant_id", "invoice_item_id");

-- A delivery line is billed once. A credit note for a billing error releases it (AUT-4541).
CREATE UNIQUE INDEX "invoice_delivery_lines_active_delivery_line_key" ON "invoice_delivery_lines"("tenant_id", "delivery_line_id") WHERE "released_by_credit_note_id" IS NULL;

-- AddForeignKey
ALTER TABLE "invoice_delivery_lines" ADD CONSTRAINT "invoice_delivery_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_delivery_lines" ADD CONSTRAINT "invoice_delivery_lines_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_delivery_lines" ADD CONSTRAINT "invoice_delivery_lines_tenant_id_invoice_item_id_fkey" FOREIGN KEY ("tenant_id", "invoice_item_id") REFERENCES "invoice_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_delivery_lines" ADD CONSTRAINT "invoice_delivery_lines_tenant_id_delivery_line_id_fkey" FOREIGN KEY ("tenant_id", "delivery_line_id") REFERENCES "sales_delivery_lines"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_delivery_lines" ADD CONSTRAINT "invoice_delivery_lines_tenant_id_released_by_credit_note_i_fkey" FOREIGN KEY ("tenant_id", "released_by_credit_note_id") REFERENCES "credit_notes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
