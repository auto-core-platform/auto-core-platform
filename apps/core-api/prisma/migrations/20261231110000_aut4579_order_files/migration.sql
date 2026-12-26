-- AUT-4579: order file per supplier and brand. Expand-only: one enum, four new tables, one nullable column.

-- CreateEnum
CREATE TYPE "OrderMethod" AS ENUM ('EMAIL', 'FILE', 'PORTAL');

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "order_type" TEXT;

-- CreateTable
CREATE TABLE "order_file_formats" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'CONFIGURABLE',
    "spec" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "order_file_formats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_order_settings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "brand_id" INTEGER,
    "method" "OrderMethod" NOT NULL,
    "format_id" TEXT,
    "portal_url" TEXT,
    "customer_number" TEXT,
    "order_types" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "vendor_order_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_files" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "setting_id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "sha256" TEXT NOT NULL,
    "line_snapshot" JSONB NOT NULL,
    "created_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "purchase_order_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_uploads" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "setting_id" TEXT NOT NULL,
    "portal_order_number" TEXT,
    "line_snapshot" JSONB NOT NULL,
    "confirmed_by_user_id" TEXT,
    "confirmed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "purchase_order_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_file_formats_tenant_id_id_key" ON "order_file_formats"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "order_file_formats_tenant_id_name_key" ON "order_file_formats"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "vendor_order_settings_tenant_id_format_id_idx" ON "vendor_order_settings"("tenant_id", "format_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_order_settings_tenant_id_id_key" ON "vendor_order_settings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_order_settings_tenant_id_vendor_id_brand_id_key" ON "vendor_order_settings"("tenant_id", "vendor_id", "brand_id");

-- CreateIndex
CREATE INDEX "purchase_order_files_tenant_id_purchase_order_id_setting_id_idx" ON "purchase_order_files"("tenant_id", "purchase_order_id", "setting_id", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_files_tenant_id_id_key" ON "purchase_order_files"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_uploads_tenant_id_id_key" ON "purchase_order_uploads"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_uploads_tenant_id_purchase_order_id_setting__key" ON "purchase_order_uploads"("tenant_id", "purchase_order_id", "setting_id");

-- AddForeignKey
ALTER TABLE "order_file_formats" ADD CONSTRAINT "order_file_formats_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_order_settings" ADD CONSTRAINT "vendor_order_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_order_settings" ADD CONSTRAINT "vendor_order_settings_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_order_settings" ADD CONSTRAINT "vendor_order_settings_tenant_id_brand_id_fkey" FOREIGN KEY ("tenant_id", "brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_order_settings" ADD CONSTRAINT "vendor_order_settings_tenant_id_format_id_fkey" FOREIGN KEY ("tenant_id", "format_id") REFERENCES "order_file_formats"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_files" ADD CONSTRAINT "purchase_order_files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_files" ADD CONSTRAINT "purchase_order_files_tenant_id_purchase_order_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_uploads" ADD CONSTRAINT "purchase_order_uploads_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_uploads" ADD CONSTRAINT "purchase_order_uploads_tenant_id_purchase_order_id_fkey" FOREIGN KEY ("tenant_id", "purchase_order_id") REFERENCES "purchase_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One default setting (no brand) per supplier.
CREATE UNIQUE INDEX "vendor_order_settings_one_default_key" ON "vendor_order_settings"("tenant_id", "vendor_id") WHERE "brand_id" IS NULL;
