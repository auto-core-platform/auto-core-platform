-- AUT-4687: German register setup at the TSE. Expand-only.

ALTER TABLE "cash_registers" ADD COLUMN "tse_released_at" TIMESTAMP(3);

CREATE TABLE "german_tse_units" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "env" "FiscalRegisterEnv" NOT NULL,
    "provider_tss_id" TEXT NOT NULL,
    "secrets_envelope" TEXT,
    "serial_number" TEXT,
    "certification_id" TEXT,
    "initialized_at" TIMESTAMP(3),
    "retiring_at" TIMESTAMP(3),
    "export_id" TEXT,
    "export_content" BYTEA,
    "export_sha256" TEXT,
    "disabled_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "german_tse_units_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "german_tse_units_tenant_id_id_key" ON "german_tse_units"("tenant_id", "id");
CREATE UNIQUE INDEX "german_tse_units_tenant_id_provider_tss_id_key" ON "german_tse_units"("tenant_id", "provider_tss_id");
CREATE INDEX "german_tse_units_tenant_id_site_id_idx" ON "german_tse_units"("tenant_id", "site_id");
-- One unit per site and environment while it is in use.
CREATE UNIQUE INDEX "german_tse_units_in_use_key" ON "german_tse_units"("tenant_id", "site_id", "env") WHERE "retiring_at" IS NULL;

ALTER TABLE "german_tse_units" ADD CONSTRAINT "german_tse_units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "german_tse_units" ADD CONSTRAINT "german_tse_units_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
