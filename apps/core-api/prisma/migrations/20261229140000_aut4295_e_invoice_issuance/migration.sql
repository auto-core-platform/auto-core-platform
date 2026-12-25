-- AUT-4295: structured issuance evidence, private XML staging and publication outbox.
-- CreateTable
CREATE TABLE "e_invoice_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "profile_code" TEXT NOT NULL,
    "profile_version" TEXT NOT NULL,
    "snapshot_sha256" TEXT NOT NULL,
    "xml_sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e_invoice_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "e_invoice_stages" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "encrypted_bytes" BYTEA NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e_invoice_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "e_invoice_validations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "tool_version" TEXT NOT NULL,
    "bundle_version" TEXT NOT NULL,
    "bundle_sha256" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "rule_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "report_sha256" TEXT NOT NULL,
    "checked_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "e_invoice_validations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "e_invoice_dispatches" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "request_key" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "e_invoice_dispatches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_documents_tenant_id_id_key" ON "e_invoice_documents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_documents_tenant_id_invoice_id_key" ON "e_invoice_documents"("tenant_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_stages_tenant_id_document_id_kind_key" ON "e_invoice_stages"("tenant_id", "document_id", "kind");

-- CreateIndex
CREATE INDEX "e_invoice_validations_tenant_id_document_id_idx" ON "e_invoice_validations"("tenant_id", "document_id");

-- CreateIndex
CREATE INDEX "e_invoice_dispatches_tenant_id_state_idx" ON "e_invoice_dispatches"("tenant_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "e_invoice_dispatches_tenant_id_document_id_operation_reques_key" ON "e_invoice_dispatches"("tenant_id", "document_id", "operation", "request_key");

-- AddForeignKey
ALTER TABLE "e_invoice_documents" ADD CONSTRAINT "e_invoice_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_documents" ADD CONSTRAINT "e_invoice_documents_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_documents" ADD CONSTRAINT "e_invoice_documents_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_documents" ADD CONSTRAINT "e_invoice_documents_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_stages" ADD CONSTRAINT "e_invoice_stages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_stages" ADD CONSTRAINT "e_invoice_stages_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "e_invoice_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_validations" ADD CONSTRAINT "e_invoice_validations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_validations" ADD CONSTRAINT "e_invoice_validations_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "e_invoice_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_dispatches" ADD CONSTRAINT "e_invoice_dispatches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_invoice_dispatches" ADD CONSTRAINT "e_invoice_dispatches_tenant_id_document_id_fkey" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "e_invoice_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
