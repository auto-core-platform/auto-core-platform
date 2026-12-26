-- AUT-4498: Austrian register setup. Expand-only.

ALTER TYPE "RegisterOutageKind" ADD VALUE 'PROVIDER';

CREATE TYPE "RegisterReceiptType" AS ENUM ('INITIALIZATION', 'MONTHLY_CLOSE', 'YEARLY_CLOSE', 'DECOMMISSION', 'SIGNATURE_CREATION_UNIT_FAULT_CLEARANCE');

CREATE TYPE "RegisterReceiptCheck" AS ENUM ('PENDING', 'OK', 'FAILED');

ALTER TABLE "tenants" ADD COLUMN "is_test_tenant" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "fiscal_provider_accounts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "provider_organization_id" TEXT,
    "api_credentials_envelope" TEXT,
    "finanzonline_verified_at" TIMESTAMP(3),
    "provider_unit_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fiscal_provider_accounts_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "register_receipts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "provider_receipt_id" TEXT NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "receipt_type" "RegisterReceiptType" NOT NULL,
    "signed_at" TIMESTAMP(3) NOT NULL,
    "answer" JSONB NOT NULL,
    "check_result" "RegisterReceiptCheck" NOT NULL DEFAULT 'PENDING',
    "checked_at" TIMESTAMP(3),
    "printed_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "register_receipts_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "register_exports" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "register_exports_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "fiscal_provider_accounts_tenant_id_id_key" ON "fiscal_provider_accounts"("tenant_id", "id");
-- CreateIndex
CREATE UNIQUE INDEX "fiscal_provider_accounts_tenant_id_legal_entity_id_key" ON "fiscal_provider_accounts"("tenant_id", "legal_entity_id");
-- CreateIndex
CREATE INDEX "register_receipts_tenant_id_register_id_signed_at_idx" ON "register_receipts"("tenant_id", "register_id", "signed_at");
-- CreateIndex
CREATE UNIQUE INDEX "register_receipts_tenant_id_id_key" ON "register_receipts"("tenant_id", "id");
-- CreateIndex
CREATE UNIQUE INDEX "register_receipts_tenant_id_register_id_provider_receipt_id_key" ON "register_receipts"("tenant_id", "register_id", "provider_receipt_id");
-- CreateIndex
CREATE UNIQUE INDEX "register_exports_tenant_id_id_key" ON "register_exports"("tenant_id", "id");
-- CreateIndex
CREATE UNIQUE INDEX "register_exports_tenant_id_register_id_key" ON "register_exports"("tenant_id", "register_id");
-- AddForeignKey
ALTER TABLE "fiscal_provider_accounts" ADD CONSTRAINT "fiscal_provider_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "fiscal_provider_accounts" ADD CONSTRAINT "fiscal_provider_accounts_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "register_receipts" ADD CONSTRAINT "register_receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "register_receipts" ADD CONSTRAINT "register_receipts_tenant_id_site_id_register_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "register_id") REFERENCES "cash_registers"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "register_exports" ADD CONSTRAINT "register_exports_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "register_exports" ADD CONSTRAINT "register_exports_tenant_id_site_id_register_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "register_id") REFERENCES "cash_registers"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
