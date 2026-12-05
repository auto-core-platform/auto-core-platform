-- AUT-1183: scanner integration models, user links and request log (ADR-0044 section 2). Expand-only.
-- New tables only; no existing row is rewritten. The request log has no body column by design.

-- CreateEnum
CREATE TYPE "ScannerProvider" AS ENUM ('AUTOSCAN');

-- CreateTable
CREATE TABLE "scanner_integrations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "provider" "ScannerProvider" NOT NULL DEFAULT 'AUTOSCAN',
    "name" TEXT NOT NULL,
    "basic_username" TEXT NOT NULL,
    "access_key_hash" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "hash_version" INTEGER NOT NULL DEFAULT 1,
    "enabled_modules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "anonymous_reads" BOOLEAN NOT NULL DEFAULT false,
    "ip_allowlist" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "request_budget_per_minute" INTEGER NOT NULL DEFAULT 120,
    "rate_window_count" INTEGER NOT NULL DEFAULT 0,
    "rate_window_expires_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "rotated_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scanner_installations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "integration_id" TEXT NOT NULL,
    "installation_id" TEXT NOT NULL,
    "name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_installations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scanner_storage_mappings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "scanner_installation_id" TEXT NOT NULL,
    "storage_code" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "warehouse_location_id" TEXT,
    "receiving_bin_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_storage_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scanner_user_links" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "integration_id" TEXT NOT NULL,
    "scanner_user_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_user_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scanner_request_logs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "integration_id" TEXT NOT NULL,
    "scanner_installation_id" TEXT,
    "user_link_id" TEXT,
    "site_id" TEXT,
    "operation" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "status_code" INTEGER NOT NULL,
    "reason" TEXT,
    "latency_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scanner_request_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scanner_integrations_tenant_id_created_at_idx" ON "scanner_integrations"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_integrations_tenant_id_id_key" ON "scanner_integrations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_integrations_tenant_id_basic_username_key" ON "scanner_integrations"("tenant_id", "basic_username");

-- CreateIndex
CREATE INDEX "scanner_installations_tenant_id_integration_id_idx" ON "scanner_installations"("tenant_id", "integration_id");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_installations_tenant_id_id_key" ON "scanner_installations"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_installations_tenant_id_integration_id_installation_key" ON "scanner_installations"("tenant_id", "integration_id", "installation_id");

-- CreateIndex
CREATE INDEX "scanner_storage_mappings_tenant_id_site_id_idx" ON "scanner_storage_mappings"("tenant_id", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_storage_mappings_tenant_id_scanner_installation_id__key" ON "scanner_storage_mappings"("tenant_id", "scanner_installation_id", "storage_code");

-- CreateIndex
CREATE INDEX "scanner_user_links_tenant_id_user_id_idx" ON "scanner_user_links"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_user_links_tenant_id_id_key" ON "scanner_user_links"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "scanner_user_links_tenant_id_integration_id_scanner_user_id_key" ON "scanner_user_links"("tenant_id", "integration_id", "scanner_user_id");

-- CreateIndex
CREATE INDEX "scanner_request_logs_tenant_id_created_at_idx" ON "scanner_request_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "scanner_request_logs_tenant_id_integration_id_created_at_idx" ON "scanner_request_logs"("tenant_id", "integration_id", "created_at");

-- AddForeignKey
ALTER TABLE "scanner_integrations" ADD CONSTRAINT "scanner_integrations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_installations" ADD CONSTRAINT "scanner_installations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_installations" ADD CONSTRAINT "scanner_installations_tenant_id_integration_id_fkey" FOREIGN KEY ("tenant_id", "integration_id") REFERENCES "scanner_integrations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_storage_mappings" ADD CONSTRAINT "scanner_storage_mappings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_storage_mappings" ADD CONSTRAINT "scanner_storage_mappings_tenant_id_scanner_installation_id_fkey" FOREIGN KEY ("tenant_id", "scanner_installation_id") REFERENCES "scanner_installations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_storage_mappings" ADD CONSTRAINT "scanner_storage_mappings_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_storage_mappings" ADD CONSTRAINT "scanner_storage_mappings_tenant_id_site_id_warehouse_locat_fkey" FOREIGN KEY ("tenant_id", "site_id", "warehouse_location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_storage_mappings" ADD CONSTRAINT "scanner_storage_mappings_tenant_id_site_id_receiving_bin_i_fkey" FOREIGN KEY ("tenant_id", "site_id", "receiving_bin_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_user_links" ADD CONSTRAINT "scanner_user_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_user_links" ADD CONSTRAINT "scanner_user_links_tenant_id_integration_id_fkey" FOREIGN KEY ("tenant_id", "integration_id") REFERENCES "scanner_integrations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_user_links" ADD CONSTRAINT "scanner_user_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_request_logs" ADD CONSTRAINT "scanner_request_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_request_logs" ADD CONSTRAINT "scanner_request_logs_tenant_id_integration_id_fkey" FOREIGN KEY ("tenant_id", "integration_id") REFERENCES "scanner_integrations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_request_logs" ADD CONSTRAINT "scanner_request_logs_tenant_id_scanner_installation_id_fkey" FOREIGN KEY ("tenant_id", "scanner_installation_id") REFERENCES "scanner_installations"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_request_logs" ADD CONSTRAINT "scanner_request_logs_tenant_id_user_link_id_fkey" FOREIGN KEY ("tenant_id", "user_link_id") REFERENCES "scanner_user_links"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_request_logs" ADD CONSTRAINT "scanner_request_logs_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Budget stays in a sane range.
ALTER TABLE "scanner_integrations" ADD CONSTRAINT "scanner_integrations_request_budget_check"
  CHECK ("request_budget_per_minute" BETWEEN 1 AND 6000);
