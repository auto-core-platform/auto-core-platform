-- AUT-4300: e-mail delivery of verified archive artifacts and channel approvals.
-- AlterTable
ALTER TABLE "e_invoice_dispatches" ADD COLUMN     "provider_ref" TEXT,
ADD COLUMN     "recipient_ref" TEXT,
ADD COLUMN     "request_sha256" TEXT,
ADD COLUMN     "requested_by" TEXT;

-- CreateTable
CREATE TABLE "e_invoice_channel_approvals" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "profile_code" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "release_id" TEXT NOT NULL,
    "evidence_reference" TEXT NOT NULL,
    "approved_by" TEXT NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e_invoice_channel_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_channel_approvals_tenant_id_legal_entity_id_profi_key" ON "e_invoice_channel_approvals"("tenant_id", "legal_entity_id", "profile_code", "channel", "release_id");

-- AddForeignKey
ALTER TABLE "e_invoice_channel_approvals" ADD CONSTRAINT "e_invoice_channel_approvals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_channel_approvals" ADD CONSTRAINT "e_invoice_channel_approvals_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
