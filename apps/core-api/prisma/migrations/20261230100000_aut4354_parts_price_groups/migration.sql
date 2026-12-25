-- AUT-4354 (ADR-0056): part groups, price lists, parts price groups with ordered rules, line price source and
-- workshop line discount. Expand-only: new tables and nullable or defaulted columns.

-- CreateEnum
CREATE TYPE "PriceSource" AS ENUM ('MANUAL', 'PACKAGE', 'GROUP_RULE', 'COMMON_PRICE');

-- CreateEnum
CREATE TYPE "PartsPriceBasis" AS ENUM ('SALES_PRICE', 'COST', 'PRICE_LIST');

-- CreateEnum
CREATE TYPE "PartsPriceRangeBasis" AS ENUM ('COST', 'SALES_PRICE');

-- AlterTable
ALTER TABLE "catalog_items" ADD COLUMN     "parts_group_id" UUID;

-- AlterTable
ALTER TABLE "cost_bearer_payers" ADD COLUMN     "parts_price_group_id" UUID;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "parts_price_group_id" UUID,
ADD COLUMN     "show_parts_discount" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "price_group_code" TEXT,
ADD COLUMN     "price_rule_id" UUID,
ADD COLUMN     "price_source" "PriceSource",
ADD COLUMN     "priced_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "show_parts_discount" BOOLEAN;

-- AlterTable
ALTER TABLE "sales_order_items" ADD COLUMN     "price_group_code" TEXT,
ADD COLUMN     "price_rule_id" UUID,
ADD COLUMN     "price_source" "PriceSource",
ADD COLUMN     "priced_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "show_parts_discount" BOOLEAN;

-- AlterTable
ALTER TABLE "workshop_orders" ADD COLUMN     "show_parts_discount" BOOLEAN;

-- AlterTable
ALTER TABLE "workshop_task_line_items" ADD COLUMN     "line_discount_type" "DiscountType",
ADD COLUMN     "line_discount_value" DECIMAL(10,2),
ADD COLUMN     "price_group_code" TEXT,
ADD COLUMN     "price_rule_id" UUID,
ADD COLUMN     "price_source" "PriceSource",
ADD COLUMN     "priced_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "parts_groups" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parts_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parts_price_lists" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parts_price_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parts_price_list_items" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "price_list_id" UUID NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "valid_from" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parts_price_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parts_price_groups" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parts_price_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parts_price_rules" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "group_id" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "brand_id" INTEGER,
    "parts_group_id" UUID,
    "revenue_group_id" INTEGER,
    "range_basis" "PartsPriceRangeBasis",
    "range_min" DECIMAL(10,2),
    "range_max" DECIMAL(10,2),
    "valid_from" DATE,
    "valid_to" DATE,
    "basis" "PartsPriceBasis" NOT NULL,
    "price_list_id" UUID,
    "markup_percent" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parts_price_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "parts_groups_tenant_id_id_key" ON "parts_groups"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "parts_groups_tenant_id_code_key" ON "parts_groups"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "parts_price_lists_tenant_id_id_key" ON "parts_price_lists"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "parts_price_lists_tenant_id_code_key" ON "parts_price_lists"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "parts_price_list_items_tenant_id_catalog_item_id_idx" ON "parts_price_list_items"("tenant_id", "catalog_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "parts_price_list_items_tenant_id_price_list_id_catalog_item_key" ON "parts_price_list_items"("tenant_id", "price_list_id", "catalog_item_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "parts_price_groups_tenant_id_id_key" ON "parts_price_groups"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "parts_price_groups_tenant_id_code_key" ON "parts_price_groups"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "parts_price_rules_tenant_id_group_id_sequence_key" ON "parts_price_rules"("tenant_id", "group_id", "sequence");

-- AddForeignKey
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_tenant_id_parts_group_id_fkey" FOREIGN KEY ("tenant_id", "parts_group_id") REFERENCES "parts_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_parts_price_group_id_fkey" FOREIGN KEY ("tenant_id", "parts_price_group_id") REFERENCES "parts_price_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_bearer_payers" ADD CONSTRAINT "cost_bearer_payers_tenant_id_parts_price_group_id_fkey" FOREIGN KEY ("tenant_id", "parts_price_group_id") REFERENCES "parts_price_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_groups" ADD CONSTRAINT "parts_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_lists" ADD CONSTRAINT "parts_price_lists_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_list_items" ADD CONSTRAINT "parts_price_list_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_list_items" ADD CONSTRAINT "parts_price_list_items_tenant_id_price_list_id_fkey" FOREIGN KEY ("tenant_id", "price_list_id") REFERENCES "parts_price_lists"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_list_items" ADD CONSTRAINT "parts_price_list_items_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_groups" ADD CONSTRAINT "parts_price_groups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_rules" ADD CONSTRAINT "parts_price_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_rules" ADD CONSTRAINT "parts_price_rules_tenant_id_group_id_fkey" FOREIGN KEY ("tenant_id", "group_id") REFERENCES "parts_price_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_rules" ADD CONSTRAINT "parts_price_rules_tenant_id_brand_id_fkey" FOREIGN KEY ("tenant_id", "brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_rules" ADD CONSTRAINT "parts_price_rules_tenant_id_parts_group_id_fkey" FOREIGN KEY ("tenant_id", "parts_group_id") REFERENCES "parts_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_rules" ADD CONSTRAINT "parts_price_rules_tenant_id_revenue_group_id_fkey" FOREIGN KEY ("tenant_id", "revenue_group_id") REFERENCES "revenue_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parts_price_rules" ADD CONSTRAINT "parts_price_rules_tenant_id_price_list_id_fkey" FOREIGN KEY ("tenant_id", "price_list_id") REFERENCES "parts_price_lists"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one default group per tenant.
CREATE UNIQUE INDEX "parts_price_groups_tenant_default_key" ON "parts_price_groups"("tenant_id") WHERE "is_default";
