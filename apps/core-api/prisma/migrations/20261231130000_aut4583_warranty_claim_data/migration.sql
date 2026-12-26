-- AUT-4583: claim fields per brand. Only new nullable columns and a new table; existing claims are unchanged.
ALTER TABLE "warranty_claims"
  ADD COLUMN "claim_data" JSONB,
  ADD COLUMN "causing_part_line_item_id" TEXT,
  ADD COLUMN "main_labour_line_item_id" TEXT,
  ADD COLUMN "brand_setting_snapshot" JSONB,
  ADD COLUMN "submitted_data" JSONB,
  ADD COLUMN "approved_amount_net" DECIMAL(12,2);

CREATE TABLE "warranty_brand_settings" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "brand_id" INTEGER NOT NULL,
  "config" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "warranty_brand_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "warranty_brand_settings_tenant_id_brand_id_key" ON "warranty_brand_settings"("tenant_id", "brand_id");
CREATE INDEX "warranty_brand_settings_tenant_id_idx" ON "warranty_brand_settings"("tenant_id");

ALTER TABLE "warranty_brand_settings"
  ADD CONSTRAINT "warranty_brand_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "warranty_brand_settings"
  ADD CONSTRAINT "warranty_brand_settings_tenant_id_brand_id_fkey" FOREIGN KEY ("tenant_id", "brand_id") REFERENCES "brands"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
