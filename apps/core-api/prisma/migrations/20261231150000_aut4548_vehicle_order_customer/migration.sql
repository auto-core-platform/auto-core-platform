-- CreateEnum
CREATE TYPE "VehicleOrderSignature" AS ENUM ('NONE', 'SIGNED', 'REOPENED');

-- CreateEnum
CREATE TYPE "VehicleOrderCustomerChangeKind" AS ENUM ('ASSIGNED', 'WITHDRAWN', 'CANCELLED', 'REOPENED');

-- AlterTable
ALTER TABLE "vehicle_orders" ADD COLUMN     "agreed_price_gross" DECIMAL(12,2),
ADD COLUMN     "contract_date" DATE,
ADD COLUMN     "customer_id" TEXT,
ADD COLUMN     "deposit_note" TEXT,
ADD COLUMN     "seller_employee_id" TEXT,
ADD COLUMN     "signature_state" "VehicleOrderSignature" NOT NULL DEFAULT 'NONE';

-- CreateTable
CREATE TABLE "vehicle_order_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_order_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "storage_bucket" TEXT,
    "storage_key" TEXT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "signed_on" DATE NOT NULL,
    "actor_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_order_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_order_customer_changes" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_order_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "kind" "VehicleOrderCustomerChangeKind" NOT NULL,
    "reason" TEXT,
    "actor_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_order_customer_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_order_documents_tenant_id_customer_id_idx" ON "vehicle_order_documents"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_order_documents_tenant_id_vehicle_order_id_version_key" ON "vehicle_order_documents"("tenant_id", "vehicle_order_id", "version");

-- CreateIndex
CREATE INDEX "vehicle_order_customer_changes_tenant_id_vehicle_order_id_idx" ON "vehicle_order_customer_changes"("tenant_id", "vehicle_order_id");

-- CreateIndex
CREATE INDEX "vehicle_order_customer_changes_tenant_id_customer_id_idx" ON "vehicle_order_customer_changes"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "vehicle_orders_tenant_id_customer_id_idx" ON "vehicle_orders"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "vehicle_orders_tenant_id_seller_employee_id_idx" ON "vehicle_orders"("tenant_id", "seller_employee_id");

-- AddForeignKey
ALTER TABLE "vehicle_orders" ADD CONSTRAINT "vehicle_orders_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_orders" ADD CONSTRAINT "vehicle_orders_tenant_id_seller_employee_id_fkey" FOREIGN KEY ("tenant_id", "seller_employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_documents" ADD CONSTRAINT "vehicle_order_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_documents" ADD CONSTRAINT "vehicle_order_documents_tenant_id_vehicle_order_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_order_id") REFERENCES "vehicle_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_documents" ADD CONSTRAINT "vehicle_order_documents_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_customer_changes" ADD CONSTRAINT "vehicle_order_customer_changes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_customer_changes" ADD CONSTRAINT "vehicle_order_customer_changes_tenant_id_vehicle_order_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_order_id") REFERENCES "vehicle_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_order_customer_changes" ADD CONSTRAINT "vehicle_order_customer_changes_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

