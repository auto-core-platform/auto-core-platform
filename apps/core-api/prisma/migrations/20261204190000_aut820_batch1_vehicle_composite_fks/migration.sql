-- AUT-820 batch 1: composite (tenant_id, x_id) FKs for vehicle, vehicle sale/purchase and vehicle ledger relations.

CREATE UNIQUE INDEX "brands_tenant_id_id_key" ON "brands"("tenant_id", "id");
CREATE UNIQUE INDEX "vendors_tenant_id_id_key" ON "vendors"("tenant_id", "id");

-- Pre-flight: abort when any row points at another tenant's row.
DO $$
DECLARE mismatches integer;
BEGIN
  SELECT count(*) INTO mismatches FROM "vehicles" c JOIN "brands" p ON p."id" = c."make_brand_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicles.make_brand_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicles" c JOIN "customers" p ON p."id" = c."customer_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicles.customer_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicles" c JOIN "customers" p ON p."id" = c."reserved_for_customer_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicles.reserved_for_customer_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_purchases" c JOIN "vendors" p ON p."id" = c."vendor_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_purchases.vendor_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_purchases" c JOIN "customers" p ON p."id" = c."customer_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_purchases.customer_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_purchases" c JOIN "vehicles" p ON p."id" = c."vehicle_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_purchases.vehicle_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_sales" c JOIN "vehicles" p ON p."id" = c."vehicle_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_sales.vehicle_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_sales" c JOIN "customers" p ON p."id" = c."customer_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_sales.customer_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_ledger_entries" c JOIN "vehicles" p ON p."id" = c."vehicle_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_ledger_entries.vehicle_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_ledger_entries" c JOIN "vehicle_purchases" p ON p."id" = c."vehicle_purchase_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_ledger_entries.vehicle_purchase_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_ledger_entries" c JOIN "vehicle_sales" p ON p."id" = c."vehicle_sale_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_ledger_entries.vehicle_sale_id', mismatches; END IF;
  SELECT count(*) INTO mismatches FROM "vehicle_ledger_entries" c JOIN "workshop_orders" p ON p."id" = c."workshop_order_id" WHERE c."tenant_id" <> p."tenant_id";
  IF mismatches > 0 THEN RAISE EXCEPTION 'AUT-820: % cross-tenant rows in vehicle_ledger_entries.workshop_order_id', mismatches; END IF;
END $$;

ALTER TABLE "vehicles" DROP CONSTRAINT "vehicles_make_brand_id_fkey";
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_make_brand_id_fkey" FOREIGN KEY ("tenant_id", "make_brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE SET NULL ("make_brand_id") ON UPDATE CASCADE;

ALTER TABLE "vehicles" DROP CONSTRAINT "vehicles_customer_id_fkey";
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE SET NULL ("customer_id") ON UPDATE CASCADE;

ALTER TABLE "vehicles" DROP CONSTRAINT "vehicles_reserved_for_customer_id_fkey";
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_reserved_for_customer_id_fkey" FOREIGN KEY ("tenant_id", "reserved_for_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE SET NULL ("reserved_for_customer_id") ON UPDATE CASCADE;

ALTER TABLE "vehicle_purchases" DROP CONSTRAINT "vehicle_purchases_vendor_id_fkey";
ALTER TABLE "vehicle_purchases" ADD CONSTRAINT "vehicle_purchases_tenant_id_vendor_id_fkey" FOREIGN KEY ("tenant_id", "vendor_id") REFERENCES "vendors"("tenant_id", "id") ON DELETE SET NULL ("vendor_id") ON UPDATE CASCADE;

ALTER TABLE "vehicle_purchases" DROP CONSTRAINT "vehicle_purchases_customer_id_fkey";
ALTER TABLE "vehicle_purchases" ADD CONSTRAINT "vehicle_purchases_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE SET NULL ("customer_id") ON UPDATE CASCADE;

ALTER TABLE "vehicle_purchases" DROP CONSTRAINT "vehicle_purchases_vehicle_id_fkey";
ALTER TABLE "vehicle_purchases" ADD CONSTRAINT "vehicle_purchases_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE SET NULL ("vehicle_id") ON UPDATE CASCADE;

ALTER TABLE "vehicle_sales" DROP CONSTRAINT "vehicle_sales_vehicle_id_fkey";
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "vehicle_sales" DROP CONSTRAINT "vehicle_sales_customer_id_fkey";
ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "vehicle_ledger_entries" DROP CONSTRAINT "vehicle_ledger_entries_vehicle_id_fkey";
ALTER TABLE "vehicle_ledger_entries" ADD CONSTRAINT "vehicle_ledger_entries_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "vehicle_ledger_entries" DROP CONSTRAINT "vehicle_ledger_entries_vehicle_purchase_id_fkey";
ALTER TABLE "vehicle_ledger_entries" ADD CONSTRAINT "vehicle_ledger_entries_tenant_id_vehicle_purchase_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_purchase_id") REFERENCES "vehicle_purchases"("tenant_id", "id") ON DELETE SET NULL ("vehicle_purchase_id") ON UPDATE CASCADE;

ALTER TABLE "vehicle_ledger_entries" DROP CONSTRAINT "vehicle_ledger_entries_vehicle_sale_id_fkey";
ALTER TABLE "vehicle_ledger_entries" ADD CONSTRAINT "vehicle_ledger_entries_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE SET NULL ("vehicle_sale_id") ON UPDATE CASCADE;

ALTER TABLE "vehicle_ledger_entries" DROP CONSTRAINT "vehicle_ledger_entries_workshop_order_id_fkey";
ALTER TABLE "vehicle_ledger_entries" ADD CONSTRAINT "vehicle_ledger_entries_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE SET NULL ("workshop_order_id") ON UPDATE CASCADE;
