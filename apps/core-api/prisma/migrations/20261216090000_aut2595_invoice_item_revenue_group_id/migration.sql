-- AUT-2595: invoice lines reference the revenue group by id; fixed sources get default groups.
-- Rollback: DROP INDEX "invoice_items_tenant_id_revenue_group_id_idx";
--   ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_tenant_id_revenue_group_id_fkey", DROP COLUMN "revenue_group_id";
--   DROP INDEX "revenue_groups_tenant_id_id_key";
--   ALTER TABLE "finance_settings" DROP COLUMN "default_revenue_group_labor_id", DROP COLUMN "default_revenue_group_fee_id",
--     DROP COLUMN "default_revenue_group_vehicle_margin_id", DROP COLUMN "default_revenue_group_manual_id";
-- The name backfill is NOT part of this migration (migrate deploy runs on production automatically):
-- run `npm run db:backfill:invoice-item-revenue-groups -w core-api` (dry-run first) on QA, production only with approval.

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
