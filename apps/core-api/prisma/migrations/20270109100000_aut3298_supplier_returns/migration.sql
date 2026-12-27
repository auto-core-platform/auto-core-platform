-- AUT-3298: returns of goods to a supplier.

-- CreateEnum
CREATE TYPE "SupplierReturnStatus" AS ENUM ('OPEN', 'SENT', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupplierReturnReason" AS ENUM ('DAMAGED', 'WRONG_PART', 'SURPLUS', 'NOT_NEEDED', 'DEFECT');

-- CreateEnum
CREATE TYPE "SupplierReturnSource" AS ENUM ('GOODS_RECEIPT', 'STOCK', 'COUNTER_CANCELLATION', 'AFTER_INSTALLATION');

-- CreateTable
CREATE TABLE "supplier_returns" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "return_number" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "status" "SupplierReturnStatus" NOT NULL DEFAULT 'OPEN',
    "source" "SupplierReturnSource" NOT NULL,
    "purchase_order_id" TEXT,
    "purchase_receipt_id" TEXT,
    "workshop_order_id" TEXT,
    "approval_number" TEXT,
    "note" TEXT,
    "sent_at" TIMESTAMP(3),
    "sent_via" TEXT,
    "portal_reference" TEXT,
    "send_started_at" TIMESTAMP(3),
    "return_deadline" DATE,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "supplier_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_return_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "return_id" TEXT NOT NULL,
    "line_no" INTEGER NOT NULL,
    "catalog_item_id" TEXT,
    "purchase_order_item_id" TEXT,
    "part_number" TEXT,
    "description" TEXT NOT NULL,
    "reason" "SupplierReturnReason" NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "approved_quantity" DECIMAL(10,3),
    "unit_cost" DECIMAL(10,2),
    "deduction_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "stocked" BOOLEAN NOT NULL DEFAULT false,
    "source_location_id" TEXT,
    "uncounted_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "shipped_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "restocked_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "scrapped_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "refused_quantity" DECIMAL(10,3) NOT NULL DEFAULT 0,
    "refusal_reason" TEXT,
    "closed_reason" TEXT,

CONSTRAINT "supplier_return_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_return_credits" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "return_line_id" TEXT NOT NULL,
    "vendor_credit_note_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "expected_amount" DECIMAL(10,2) NOT NULL,
    "credited_amount" DECIMAL(10,2) NOT NULL,
    "difference_reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "supplier_return_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_return_rules" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "brand_id" INTEGER,
    "return_days" INTEGER,
    "deduction_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "supplier_return_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_return_sequences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "current" INTEGER NOT NULL DEFAULT 0,

CONSTRAINT "supplier_return_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_returns_tenant_id_site_id_status_createdAt_idx" ON "supplier_returns"("tenant_id", "site_id", "status", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_returns_tenant_id_purchase_order_id_idx" ON "supplier_returns"("tenant_id", "purchase_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_returns_tenant_id_id_key" ON "supplier_returns"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_returns_tenant_id_return_number_key" ON "supplier_returns"("tenant_id", "return_number");

-- CreateIndex
CREATE INDEX "supplier_return_lines_tenant_id_return_id_idx" ON "supplier_return_lines"("tenant_id", "return_id");

-- CreateIndex
CREATE INDEX "supplier_return_lines_tenant_id_catalog_item_id_idx" ON "supplier_return_lines"("tenant_id", "catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_return_lines_tenant_id_id_key" ON "supplier_return_lines"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "supplier_return_credits_tenant_id_vendor_credit_note_id_idx" ON "supplier_return_credits"("tenant_id", "vendor_credit_note_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_return_credits_tenant_id_return_line_id_vendor_cre_key" ON "supplier_return_credits"("tenant_id", "return_line_id", "vendor_credit_note_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_return_rules_tenant_id_id_key" ON "supplier_return_rules"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_return_rules_tenant_id_vendor_id_brand_id_key" ON "supplier_return_rules"("tenant_id", "vendor_id", "brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_return_sequences_tenant_id_year_key" ON "supplier_return_sequences"("tenant_id", "year");

-- AddForeignKey
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_lines" ADD CONSTRAINT "supplier_return_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_lines" ADD CONSTRAINT "supplier_return_lines_tenant_id_return_id_fkey" FOREIGN KEY ("tenant_id", "return_id") REFERENCES "supplier_returns"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_credits" ADD CONSTRAINT "supplier_return_credits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_credits" ADD CONSTRAINT "supplier_return_credits_tenant_id_return_line_id_fkey" FOREIGN KEY ("tenant_id", "return_line_id") REFERENCES "supplier_return_lines"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_credits" ADD CONSTRAINT "supplier_return_credits_tenant_id_vendor_credit_note_id_fkey" FOREIGN KEY ("tenant_id", "vendor_credit_note_id") REFERENCES "vendor_credit_notes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_rules" ADD CONSTRAINT "supplier_return_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_rules" ADD CONSTRAINT "supplier_return_rules_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_rules" ADD CONSTRAINT "supplier_return_rules_tenant_id_brand_id_fkey" FOREIGN KEY ("tenant_id", "brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_sequences" ADD CONSTRAINT "supplier_return_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One default rule per supplier (NULLs are distinct in the unique index above).
CREATE UNIQUE INDEX "supplier_return_rules_default_key" ON "supplier_return_rules"("tenant_id", "vendor_id") WHERE "brand_id" IS NULL;
