-- AUT-3993: cost types of a loan beside the days, their settings and the tank size per car.
CREATE TYPE "LoanerChargeKind" AS ENUM ('FUEL', 'EXTRA_KM', 'CLEANING', 'TOLL', 'FINE', 'FINE_HANDLING', 'DAMAGE');
CREATE TYPE "LoanerChargeTaxType" AS ENUM ('STANDARD', 'NON_TAXABLE');

ALTER TABLE "loaner_vehicles" ADD COLUMN "tank_liters" INTEGER;

CREATE TABLE "loaner_charges" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "booking_id" TEXT NOT NULL,
  "kind" "LoanerChargeKind" NOT NULL,
  "description" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "tax_type" "LoanerChargeTaxType" NOT NULL,
  "tax_rate" DECIMAL(5,2) NOT NULL,
  "revenue_group_name" TEXT,
  "attachment_data_url" TEXT,
  "attachment_name" TEXT,
  "fee_line_item_id" TEXT,
  "fee_sales_order_id" TEXT,
  "waived_at" TIMESTAMP(3),
  "waived_reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loaner_charges_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loaner_charges_tenant_id_id_key" ON "loaner_charges"("tenant_id", "id");
CREATE INDEX "loaner_charges_tenant_id_idx" ON "loaner_charges"("tenant_id");
CREATE INDEX "loaner_charges_tenant_id_booking_id_idx" ON "loaner_charges"("tenant_id", "booking_id");
CREATE INDEX "loaner_charges_tenant_id_fee_line_item_id_idx" ON "loaner_charges"("tenant_id", "fee_line_item_id");
CREATE INDEX "loaner_charges_tenant_id_fee_sales_order_id_idx" ON "loaner_charges"("tenant_id", "fee_sales_order_id");
ALTER TABLE "loaner_charges" ADD CONSTRAINT "loaner_charges_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loaner_charges" ADD CONSTRAINT "loaner_charges_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "loaner_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loaner_charges" ADD CONSTRAINT "loaner_charges_tenant_id_fee_line_item_id_fkey" FOREIGN KEY ("tenant_id", "fee_line_item_id") REFERENCES "workshop_task_line_items"("tenant_id", "id") ON DELETE SET NULL ("fee_line_item_id") ON UPDATE CASCADE;
ALTER TABLE "loaner_charges" ADD CONSTRAINT "loaner_charges_tenant_id_fee_sales_order_id_fkey" FOREIGN KEY ("tenant_id", "fee_sales_order_id") REFERENCES "sales_orders"("tenant_id", "id") ON DELETE SET NULL ("fee_sales_order_id") ON UPDATE CASCADE;

CREATE TABLE "loaner_charge_settings" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "fuel_price_cents_per_liter" INTEGER,
  "fuel_flat_fee_cents" INTEGER,
  "non_taxable_revenue_group_id" INTEGER,
  "tax_types" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "loaner_charge_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "loaner_charge_settings_tenant_id_key" ON "loaner_charge_settings"("tenant_id");
CREATE INDEX "loaner_charge_settings_tenant_id_idx" ON "loaner_charge_settings"("tenant_id");
ALTER TABLE "loaner_charge_settings" ADD CONSTRAINT "loaner_charge_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
