-- AUT-2595: invoice lines reference the revenue group by id; fixed sources get default groups.
-- Rollback: DROP INDEX "invoice_items_tenant_id_revenue_group_id_idx";
--   ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_tenant_id_revenue_group_id_fkey", DROP COLUMN "revenue_group_id";
--   DROP INDEX "revenue_groups_tenant_id_id_key";
--   ALTER TABLE "finance_settings" DROP COLUMN "default_revenue_group_labor_id", DROP COLUMN "default_revenue_group_fee_id",
--     DROP COLUMN "default_revenue_group_vehicle_margin_id", DROP COLUMN "default_revenue_group_manual_id";
-- Production: run the backfill only with explicit approval (production change).

ALTER TABLE "invoice_items" ADD COLUMN "revenue_group_id" INTEGER;

ALTER TABLE "finance_settings"
  ADD COLUMN "default_revenue_group_labor_id" INTEGER,
  ADD COLUMN "default_revenue_group_fee_id" INTEGER,
  ADD COLUMN "default_revenue_group_vehicle_margin_id" INTEGER,
  ADD COLUMN "default_revenue_group_manual_id" INTEGER;

CREATE UNIQUE INDEX "revenue_groups_tenant_id_id_key" ON "revenue_groups"("tenant_id", "id");

ALTER TABLE "invoice_items"
  ADD CONSTRAINT "invoice_items_tenant_id_revenue_group_id_fkey"
  FOREIGN KEY ("tenant_id", "revenue_group_id") REFERENCES "revenue_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "invoice_items_tenant_id_revenue_group_id_idx" ON "invoice_items"("tenant_id", "revenue_group_id");

-- Backfill by name within the tenant. Names are unique per tenant, so a match is unambiguous;
-- lines whose snapshot name matches no group (e.g. fixed English names) stay NULL.
DO $$
DECLARE
  matched integer;
  unmatched integer;
BEGIN
  UPDATE "invoice_items" ii
  SET "revenue_group_id" = rg."id"
  FROM "revenue_groups" rg
  WHERE rg."tenant_id" = ii."tenant_id"
    AND rg."name" = ii."revenue_group_name"
    AND ii."revenue_group_id" IS NULL;
  GET DIAGNOSTICS matched = ROW_COUNT;
  SELECT count(*) INTO unmatched FROM "invoice_items"
    WHERE "revenue_group_id" IS NULL AND "revenue_group_name" IS NOT NULL;
  RAISE NOTICE 'AUT-2595 backfill: % invoice lines got a revenue_group_id, % named lines stay NULL', matched, unmatched;
END $$;
