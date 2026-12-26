-- AUT-4605: supplier bill of a received car and the counter entries for its difference.
ALTER TYPE "VehicleLedgerEntryType" ADD VALUE 'PURCHASE_CORRECTION';
ALTER TYPE "VehicleLedgerEntryType" ADD VALUE 'COST_OF_SALE_CORRECTION';

CREATE TYPE "VehiclePurchaseBillDecision" AS ENUM ('ACCEPTED', 'COMPLAINT');

CREATE TABLE "vehicle_purchase_bills" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_purchase_id" TEXT NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "invoice_date" DATE NOT NULL,
    "net" DECIMAL(12,2) NOT NULL,
    "vat" DECIMAL(12,2) NOT NULL,
    "decision" "VehiclePurchaseBillDecision" NOT NULL,
    "difference" DECIMAL(12,2) NOT NULL,
    "booking_date" DATE,
    "vehicle_sale_id" TEXT,
    "tax_check_required" BOOLEAN NOT NULL DEFAULT false,
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_purchase_bills_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "vehicle_purchase_bills_tenant_id_idx" ON "vehicle_purchase_bills"("tenant_id");
CREATE INDEX "vehicle_purchase_bills_tenant_id_vehicle_sale_id_idx" ON "vehicle_purchase_bills"("tenant_id", "vehicle_sale_id");
CREATE UNIQUE INDEX "vehicle_purchase_bills_tenant_id_vehicle_purchase_id_key" ON "vehicle_purchase_bills"("tenant_id", "vehicle_purchase_id");

ALTER TABLE "vehicle_purchase_bills" ADD CONSTRAINT "vehicle_purchase_bills_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_purchase_bills" ADD CONSTRAINT "vehicle_purchase_bills_tenant_id_vehicle_purchase_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_purchase_bills" ADD CONSTRAINT "vehicle_purchase_bills_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
