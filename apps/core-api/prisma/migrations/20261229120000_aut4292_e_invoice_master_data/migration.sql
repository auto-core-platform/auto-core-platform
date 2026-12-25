-- AUT-4292 / ADR-0054: seller, buyer and payment facts for structured e-invoices, and release evidence.
-- CreateEnum
CREATE TYPE "EInvoiceReleaseGate" AS ENUM ('G1_RENDERING', 'G1_PACKAGING', 'G1_VALIDATION', 'G2_BUNDLE', 'G3_ACCEPTANCE');

-- AlterTable
ALTER TABLE "legal_entities" ADD COLUMN "seller_contact_name" TEXT,
ADD COLUMN "electronic_address" TEXT,
ADD COLUMN "electronic_address_scheme" TEXT,
ADD COLUMN "payment_means_code" TEXT;

-- AlterTable
ALTER TABLE "legal_entity_e_invoice_settings" ADD COLUMN "profile_codes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "e_invoice_recipient_requirements" ADD COLUMN "preferred_profile" TEXT,
ADD COLUMN "electronic_address" TEXT,
ADD COLUMN "electronic_address_scheme" TEXT,
ADD COLUMN "buyer_reference" TEXT;

-- CreateTable
CREATE TABLE "e_invoice_release_evidence" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "gate" "EInvoiceReleaseGate" NOT NULL,
    "release_id" TEXT NOT NULL,
    "bundle_sha256" TEXT NOT NULL DEFAULT '',
    "evidence_reference" TEXT NOT NULL,
    "approved_by" TEXT NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e_invoice_release_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_e_invoice_overrides" (
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "e_invoice_profile" TEXT,
    "electronic_address" TEXT,
    "electronic_address_scheme" TEXT,
    "buyer_reference" TEXT,
    "purchase_order_reference" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_e_invoice_overrides_pkey" PRIMARY KEY ("invoice_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_release_evidence_tenant_id_legal_entity_id_gate_r_key" ON "e_invoice_release_evidence"("tenant_id", "legal_entity_id", "gate", "release_id", "bundle_sha256");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_e_invoice_overrides_tenant_id_invoice_id_key" ON "invoice_e_invoice_overrides"("tenant_id", "invoice_id");

-- AddForeignKey
ALTER TABLE "e_invoice_release_evidence" ADD CONSTRAINT "e_invoice_release_evidence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_release_evidence" ADD CONSTRAINT "e_invoice_release_evidence_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_e_invoice_overrides" ADD CONSTRAINT "invoice_e_invoice_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_e_invoice_overrides" ADD CONSTRAINT "invoice_e_invoice_overrides_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
