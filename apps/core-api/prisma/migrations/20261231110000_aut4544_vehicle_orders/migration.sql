-- CreateEnum
CREATE TYPE "VehicleOrderStatus" AS ENUM ('DRAFT', 'ORDERED', 'VIN_ASSIGNED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VehicleOrderDateKind" AS ENUM ('PROMISED', 'EXPECTED');

-- CreateEnum
CREATE TYPE "VehicleOrderDateSource" AS ENUM ('MANUAL', 'IMPORT');

-- AlterTable
ALTER TABLE "finance_settings" ADD COLUMN     "next_vehicle_order_number" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "vehicle_order_prefix" TEXT NOT NULL DEFAULT 'VO-{YYYY}-';

-- CreateTable
CREATE TABLE "vehicle_orders" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "order_number" TEXT NOT NULL,
    "status" "VehicleOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "make" TEXT NOT NULL,
    "make_brand_id" INTEGER,
    "make_key" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "variant" TEXT,
    "color" TEXT,
    "interior" TEXT,
    "model_year" INTEGER,
    "inventory_role" "VehicleInventoryRole" NOT NULL DEFAULT 'NEW',
    "list_price_net" DECIMAL(12,2),
    "expected_purchase_price_net" DECIMAL(12,2),
    "expected_tax_basis" "VehiclePurchaseTaxBasis" NOT NULL DEFAULT 'VAT_SHOWN',
    "vendor_id" TEXT,
    "supplier_order_number" TEXT,
    "promised_date" DATE,
    "expected_date" DATE,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_order_options" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_order_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "code" TEXT,
    "text" TEXT NOT NULL,
    "list_price_net" DECIMAL(12,2),

    CONSTRAINT "vehicle_order_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_order_date_changes" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_order_id" TEXT NOT NULL,
    "kind" "VehicleOrderDateKind" NOT NULL,
    "old_date" DATE,
    "new_date" DATE NOT NULL,
    "reason" TEXT,
    "source" "VehicleOrderDateSource" NOT NULL DEFAULT 'MANUAL',
    "actor_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_order_date_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_orders_tenant_id_idx" ON "vehicle_orders"("tenant_id");

-- CreateIndex
CREATE INDEX "vehicle_orders_tenant_id_site_id_status_idx" ON "vehicle_orders"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_orders_tenant_id_id_key" ON "vehicle_orders"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_orders_tenant_id_order_number_key" ON "vehicle_orders"("tenant_id", "order_number");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_orders_tenant_vendor_make_supplier_number_key" ON "vehicle_orders"("tenant_id", "vendor_id", "make_key", "supplier_order_number");

-- CreateIndex
CREATE INDEX "vehicle_order_options_tenant_id_vehicle_order_id_idx" ON "vehicle_order_options"("tenant_id", "vehicle_order_id");

-- CreateIndex
CREATE INDEX "vehicle_order_date_changes_tenant_id_vehicle_order_id_idx" ON "vehicle_order_date_changes"("tenant_id", "vehicle_order_id");

-- AddForeignKey
ALTER TABLE "vehicle_orders" ADD CONSTRAINT "vehicle_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_orders" ADD CONSTRAINT "vehicle_orders_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_orders" ADD CONSTRAINT "vehicle_orders_tenant_id_make_brand_id_fkey" FOREIGN KEY ("tenant_id", "make_brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE SET NULL ("make_brand_id") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_orders" ADD CONSTRAINT "vehicle_orders_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_options" ADD CONSTRAINT "vehicle_order_options_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_options" ADD CONSTRAINT "vehicle_order_options_tenant_id_vehicle_order_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_order_id") REFERENCES "vehicle_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_date_changes" ADD CONSTRAINT "vehicle_order_date_changes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_date_changes" ADD CONSTRAINT "vehicle_order_date_changes_tenant_id_vehicle_order_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_order_id") REFERENCES "vehicle_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

