CREATE TABLE "labor_price_group_rates" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "labor_price_group_id" UUID NOT NULL,
    "hourly_rate" DECIMAL(10,2) NOT NULL,
    "valid_from" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "labor_price_group_rates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "labor_price_group_rates_tenant_id_labor_price_group_id_vali_key" ON "labor_price_group_rates"("tenant_id", "labor_price_group_id", "valid_from");
CREATE INDEX "labor_price_group_rates_tenant_id_idx" ON "labor_price_group_rates"("tenant_id");

ALTER TABLE "labor_price_group_rates" ADD CONSTRAINT "labor_price_group_rates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "labor_price_group_rates" ADD CONSTRAINT "labor_price_group_rates_tenant_id_labor_price_group_id_fkey" FOREIGN KEY ("tenant_id", "labor_price_group_id") REFERENCES "labor_price_groups"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
