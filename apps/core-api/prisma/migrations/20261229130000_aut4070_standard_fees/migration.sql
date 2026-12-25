-- AUT-4070: standard (disposal) fees. Expand-only.
CREATE TYPE "StandardFeeChargeBasis" AS ENUM ('PER_ORDER', 'PER_PIECE', 'PER_UNIT');

CREATE TABLE "standard_fees" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "net_price" DECIMAL(10,2) NOT NULL,
    "tax_rate" DECIMAL(5,2) NOT NULL,
    "revenue_group_id" INTEGER,
    "charge_basis" "StandardFeeChargeBasis" NOT NULL DEFAULT 'PER_ORDER',
    "triggers" JSONB NOT NULL DEFAULT '[]',
    "site_settings" JSONB NOT NULL DEFAULT '[]',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "standard_fees_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "standard_fee_dismissals" (
    "tenant_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "standard_fee_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "standard_fee_dismissals_pkey" PRIMARY KEY ("tenant_id", "workshop_order_id", "standard_fee_id")
);

ALTER TABLE "workshop_task_line_items"
    ADD COLUMN "standard_fee_id" TEXT,
    ADD COLUMN "standard_fee_auto" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "revenue_group_name" TEXT;

CREATE UNIQUE INDEX "standard_fees_tenant_id_id_key" ON "standard_fees"("tenant_id", "id");
CREATE INDEX "standard_fees_tenant_id_legal_entity_id_idx" ON "standard_fees"("tenant_id", "legal_entity_id");
CREATE INDEX "standard_fee_dismissals_tenant_id_standard_fee_id_idx" ON "standard_fee_dismissals"("tenant_id", "standard_fee_id");
CREATE INDEX "workshop_task_line_items_tenant_id_standard_fee_id_idx" ON "workshop_task_line_items"("tenant_id", "standard_fee_id");

ALTER TABLE "standard_fees" ADD CONSTRAINT "standard_fees_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "standard_fees" ADD CONSTRAINT "standard_fees_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "standard_fees" ADD CONSTRAINT "standard_fees_tenant_id_revenue_group_id_fkey" FOREIGN KEY ("tenant_id", "revenue_group_id") REFERENCES "revenue_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "standard_fee_dismissals" ADD CONSTRAINT "standard_fee_dismissals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "standard_fee_dismissals" ADD CONSTRAINT "standard_fee_dismissals_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "standard_fee_dismissals" ADD CONSTRAINT "standard_fee_dismissals_tenant_id_standard_fee_id_fkey" FOREIGN KEY ("tenant_id", "standard_fee_id") REFERENCES "standard_fees"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workshop_task_line_items" ADD CONSTRAINT "workshop_task_line_items_tenant_id_standard_fee_id_fkey" FOREIGN KEY ("tenant_id", "standard_fee_id") REFERENCES "standard_fees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
