-- AUT-4289 / ADR-0054: e-invoicing switches, versioned compliance decisions and recipient requirements.
-- CreateEnum
CREATE TYPE "EInvoiceClassification" AS ENUM ('MANDATORY_EN16931', 'EXEMPT_TRANSITIONAL', 'OUT_OF_SCOPE');

-- CreateEnum
CREATE TYPE "EInvoiceCustomerType" AS ENUM ('B2C', 'B2B', 'B2G');

-- CreateTable
CREATE TABLE "legal_entity_e_invoice_settings" (
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "entitled" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "legal_entity_e_invoice_settings_pkey" PRIMARY KEY ("legal_entity_id")
);

-- CreateTable
CREATE TABLE "legal_entity_e_invoice_approvals" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "classification" "EInvoiceClassification" NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_until" DATE NOT NULL,
    "prior_year_turnover" DECIMAL(14,2),
    "turnover_year" INTEGER,
    "evidence_reference" TEXT NOT NULL,
    "approved_by" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "legal_entity_e_invoice_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "e_invoice_recipient_requirements" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "customer_type" "EInvoiceCustomerType" NOT NULL,
    "established_in_germany" BOOLEAN,
    "required_profile" TEXT,
    "pdf_consent_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "e_invoice_recipient_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "legal_entity_e_invoice_settings_tenant_id_legal_entity_id_key" ON "legal_entity_e_invoice_settings"("tenant_id", "legal_entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "legal_entity_e_invoice_approvals_tenant_id_legal_entity_id__key" ON "legal_entity_e_invoice_approvals"("tenant_id", "legal_entity_id", "version");

-- CreateIndex
CREATE INDEX "e_invoice_recipient_requirements_tenant_id_customer_id_idx" ON "e_invoice_recipient_requirements"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_recipient_requirements_tenant_id_legal_entity_id__key" ON "e_invoice_recipient_requirements"("tenant_id", "legal_entity_id", "customer_id");

-- AddForeignKey
ALTER TABLE "legal_entity_e_invoice_settings" ADD CONSTRAINT "legal_entity_e_invoice_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_entity_e_invoice_settings" ADD CONSTRAINT "legal_entity_e_invoice_settings_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_entity_e_invoice_approvals" ADD CONSTRAINT "legal_entity_e_invoice_approvals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_entity_e_invoice_approvals" ADD CONSTRAINT "legal_entity_e_invoice_approvals_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_recipient_requirements" ADD CONSTRAINT "e_invoice_recipient_requirements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_recipient_requirements" ADD CONSTRAINT "e_invoice_recipient_requirements_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_recipient_requirements" ADD CONSTRAINT "e_invoice_recipient_requirements_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "purchase_invoices_tenant_id_vendor_id_vendor_invoice_number_nor" RENAME TO "purchase_invoices_tenant_id_vendor_id_vendor_invoice_number_idx";
