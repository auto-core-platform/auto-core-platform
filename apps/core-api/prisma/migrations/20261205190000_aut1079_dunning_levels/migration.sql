-- AUT-1079: dunning flag (existing tenants stay off), B2B flat-fee switch and per-tenant dunning levels.
-- Non-destructive: only adds columns with defaults and a new table.

ALTER TABLE "finance_settings" ADD COLUMN "dunning_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "finance_settings" ADD COLUMN "dunning_b2b_flat_fee_enabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "dunning_levels" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "days_after_due" INTEGER NOT NULL,
    "payment_deadline_days" INTEGER NOT NULL,
    "min_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "fee_amount_private" DECIMAL(12,2),
    "postage_amount_private" DECIMAL(12,2),
    "consumer_fee_agb_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "fee_amount_company" DECIMAL(12,2),
    "text_de" TEXT NOT NULL DEFAULT '',
    "text_en" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dunning_levels_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "dunning_levels_tenant_id_idx" ON "dunning_levels"("tenant_id");
CREATE UNIQUE INDEX "dunning_levels_tenant_id_level_key" ON "dunning_levels"("tenant_id", "level");

ALTER TABLE "dunning_levels" ADD CONSTRAINT "dunning_levels_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
