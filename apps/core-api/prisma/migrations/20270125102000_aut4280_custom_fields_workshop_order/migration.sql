-- AUT-4280 (ADR-0053 phase 1): custom fields on workshop orders, print option, English label,
-- definition version and owner change counters.
-- Expand-only: no existing definition or value is converted and no tenant setting changes.
ALTER TYPE "CustomFieldEntity" ADD VALUE 'WORKSHOP_ORDER';

ALTER TABLE "custom_field_definitions"
    ADD COLUMN "print_on_invoice" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "label_en" VARCHAR(60),
    ADD COLUMN "option_labels_en" JSONB,
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- New tenants only; existing rows keep their value.
ALTER TABLE "tenants" ALTER COLUMN "custom_fields_enabled" SET DEFAULT true;

ALTER TABLE "workshop_orders"
    ADD COLUMN "custom_fields" JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN "vehicle_owner_change_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "vehicles" ADD COLUMN "owner_change_count" INTEGER NOT NULL DEFAULT 0;
