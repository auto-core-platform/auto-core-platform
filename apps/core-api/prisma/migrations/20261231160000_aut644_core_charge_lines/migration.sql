-- AUT-644: core charge (Pfand) and Altteil VAT lines. Expand-only.
CREATE TYPE "InvoiceLineKind" AS ENUM ('STANDARD', 'PART_EXCHANGE', 'CORE_CHARGE', 'CORE_REFUND', 'BATTERY_DEPOSIT', 'ALTTEIL_VAT', 'CORE_VALUE_AT');

ALTER TABLE "catalog_items"
  ADD COLUMN "is_exchange_part" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "core_charge_net" DECIMAL(10,2),
  ADD COLUMN "is_starter_battery" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "invoice_items"
  ADD COLUMN "line_kind" "InvoiceLineKind",
  ADD COLUMN "linked_line_id" TEXT,
  ADD COLUMN "core_value_net" DECIMAL(10,2);

ALTER TABLE "workshop_task_line_items"
  ADD COLUMN "line_kind" "InvoiceLineKind",
  ADD COLUMN "linked_line_id" TEXT,
  ADD COLUMN "core_value_net" DECIMAL(10,2);

ALTER TABLE "legal_entities" ADD COLUMN "at_core_value_taxation" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "customers" ADD COLUMN "vat_flat_rate_farmer" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "workshop_task_line_items_tenant_id_linked_line_id_idx" ON "workshop_task_line_items"("tenant_id", "linked_line_id");

ALTER TABLE "workshop_task_line_items"
  ADD CONSTRAINT "workshop_task_line_items_tenant_id_linked_line_id_fkey"
  FOREIGN KEY ("tenant_id", "linked_line_id") REFERENCES "workshop_task_line_items"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
