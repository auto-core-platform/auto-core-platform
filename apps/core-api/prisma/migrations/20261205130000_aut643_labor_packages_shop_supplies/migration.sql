-- AUT-643: labor packages with versions, shop supplies settings per legal entity (expand-only).

-- CreateEnum
CREATE TYPE "ShopSuppliesBase" AS ENUM ('LABOR', 'PARTS', 'BOTH');

-- CreateEnum
CREATE TYPE "LaborPackageItemType" AS ENUM ('LABOR', 'PART', 'TEXT');

-- AlterEnum
ALTER TYPE "ImportEntityType" ADD VALUE 'LABOR_PACKAGE';

-- AlterTable
ALTER TABLE "legal_entities" ADD COLUMN     "shop_supplies_base" "ShopSuppliesBase" NOT NULL DEFAULT 'BOTH',
ADD COLUMN     "shop_supplies_cap_net" DECIMAL(10,2),
ADD COLUMN     "shop_supplies_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shop_supplies_percent" DECIMAL(5,2),
ADD COLUMN     "shop_supplies_revenue_group" TEXT;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "is_shop_supplies" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "workshop_task_line_items" ADD COLUMN     "package_group_id" UUID,
ADD COLUMN     "package_version_id" UUID;

-- CreateTable
CREATE TABLE "labor_packages" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "make_brand_id" INTEGER,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "labor_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labor_package_versions" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "package_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "fixed_price_net" DECIMAL(10,2),
    "fit_make" TEXT,
    "fit_model" TEXT,
    "fit_year_from" INTEGER,
    "fit_year_to" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "labor_package_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labor_package_items" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "version_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "type" "LaborPackageItemType" NOT NULL,
    "description" TEXT,
    "labor_operation_id" UUID,
    "catalog_item_id" TEXT,
    "quantity" DECIMAL(10,3) NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(10,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "labor_package_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "labor_packages_tenant_id_idx" ON "labor_packages"("tenant_id");

-- CreateIndex
CREATE INDEX "labor_packages_make_brand_id_idx" ON "labor_packages"("make_brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "labor_packages_tenant_id_id_key" ON "labor_packages"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "labor_packages_tenant_id_code_key" ON "labor_packages"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "labor_package_versions_tenant_id_idx" ON "labor_package_versions"("tenant_id");

-- CreateIndex
CREATE INDEX "labor_package_versions_package_id_valid_from_idx" ON "labor_package_versions"("package_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "labor_package_versions_tenant_id_id_key" ON "labor_package_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "labor_package_versions_tenant_id_package_id_version_key" ON "labor_package_versions"("tenant_id", "package_id", "version");

-- CreateIndex
CREATE INDEX "labor_package_items_tenant_id_idx" ON "labor_package_items"("tenant_id");

-- CreateIndex
CREATE INDEX "labor_package_items_version_id_idx" ON "labor_package_items"("version_id");

-- CreateIndex
CREATE INDEX "labor_package_items_labor_operation_id_idx" ON "labor_package_items"("labor_operation_id");

-- CreateIndex
CREATE INDEX "labor_package_items_catalog_item_id_idx" ON "labor_package_items"("catalog_item_id");

-- CreateIndex
CREATE INDEX "workshop_task_line_items_tenant_id_package_version_id_idx" ON "workshop_task_line_items"("tenant_id", "package_version_id");

-- AddForeignKey
ALTER TABLE "workshop_task_line_items" ADD CONSTRAINT "workshop_task_line_items_tenant_id_package_version_id_fkey" FOREIGN KEY ("tenant_id", "package_version_id") REFERENCES "labor_package_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_packages" ADD CONSTRAINT "labor_packages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_packages" ADD CONSTRAINT "labor_packages_make_brand_id_fkey" FOREIGN KEY ("tenant_id", "make_brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE SET NULL ("make_brand_id") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_package_versions" ADD CONSTRAINT "labor_package_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_package_versions" ADD CONSTRAINT "labor_package_versions_tenant_id_package_id_fkey" FOREIGN KEY ("tenant_id", "package_id") REFERENCES "labor_packages"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_package_items" ADD CONSTRAINT "labor_package_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_package_items" ADD CONSTRAINT "labor_package_items_tenant_id_version_id_fkey" FOREIGN KEY ("tenant_id", "version_id") REFERENCES "labor_package_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_package_items" ADD CONSTRAINT "labor_package_items_tenant_id_labor_operation_id_fkey" FOREIGN KEY ("tenant_id", "labor_operation_id") REFERENCES "labor_operations"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labor_package_items" ADD CONSTRAINT "labor_package_items_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE SET NULL ("catalog_item_id") ON UPDATE CASCADE;


ALTER TABLE "labor_package_versions" ADD CONSTRAINT "labor_package_versions_valid_range_check"
  CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
