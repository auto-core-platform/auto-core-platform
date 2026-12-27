CREATE TABLE "labor_rate_changes" (
    "id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "labor_operation_id" UUID,
    "labor_category_id" UUID,
    "hourly_rate" DECIMAL(10,2) NOT NULL,
    "valid_from" DATE NOT NULL,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "labor_rate_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "labor_rate_changes_one_target_check" CHECK (num_nonnulls("labor_operation_id", "labor_category_id") = 1)
);

CREATE UNIQUE INDEX "labor_rate_changes_tenant_id_labor_operation_id_valid_from_key" ON "labor_rate_changes"("tenant_id", "labor_operation_id", "valid_from");
CREATE UNIQUE INDEX "labor_rate_changes_tenant_id_labor_category_id_valid_from_key" ON "labor_rate_changes"("tenant_id", "labor_category_id", "valid_from");
CREATE INDEX "labor_rate_changes_tenant_id_valid_from_idx" ON "labor_rate_changes"("tenant_id", "valid_from");

CREATE UNIQUE INDEX "labor_categories_tenant_id_id_key" ON "labor_categories"("tenant_id", "id");

ALTER TABLE "labor_rate_changes" ADD CONSTRAINT "labor_rate_changes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "labor_rate_changes" ADD CONSTRAINT "labor_rate_changes_tenant_id_labor_operation_id_fkey" FOREIGN KEY ("tenant_id", "labor_operation_id") REFERENCES "labor_operations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "labor_rate_changes" ADD CONSTRAINT "labor_rate_changes_tenant_id_labor_category_id_fkey" FOREIGN KEY ("tenant_id", "labor_category_id") REFERENCES "labor_categories"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
