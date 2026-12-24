-- AUT-4168: disposal of a stored tyre set needs a reason and the customer's consent. Expand-only.
ALTER TYPE "TyreSetEventType" ADD VALUE 'DISPOSAL_REVERTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'TYRE_DISPOSAL_CONFIRMATION';

CREATE TYPE "TyreDisposalConsentType" AS ENUM ('WRITTEN', 'VERBAL');
CREATE TYPE "TyreDisposalState" AS ENUM ('PENDING', 'DISPOSED', 'OBJECTED', 'CANCELLED', 'REVERTED');
CREATE TYPE "TyreSetDocumentKind" AS ENUM ('CONSENT', 'DISPOSER_PROOF');

CREATE TABLE "tyre_set_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "tyre_set_id" TEXT NOT NULL,
    "kind" "TyreSetDocumentKind" NOT NULL,
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "filename" TEXT NOT NULL,
    "uploaded_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tyre_set_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tyre_set_disposals" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "tyre_set_id" TEXT NOT NULL,
    "state" "TyreDisposalState" NOT NULL,
    "reason" TEXT NOT NULL,
    "consent_type" "TyreDisposalConsentType" NOT NULL,
    "consent_date" DATE NOT NULL,
    "consent_time" VARCHAR(5),
    "consent_person_name" TEXT,
    "consent_staff_name" TEXT,
    "consent_document_id" TEXT,
    "earliest_disposal_on" DATE,
    "confirmation_outbox_id" TEXT,
    "requested_by_user_id" TEXT,
    "disposed_at" TIMESTAMP(3),
    "disposed_by_user_id" TEXT,
    "closed_at" TIMESTAMP(3),
    "closed_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tyre_set_disposals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tyre_set_documents_tenant_id_id_key" ON "tyre_set_documents"("tenant_id", "id");
CREATE INDEX "tyre_set_documents_tenant_id_tyre_set_id_idx" ON "tyre_set_documents"("tenant_id", "tyre_set_id");
CREATE INDEX "tyre_set_disposals_tenant_id_tyre_set_id_idx" ON "tyre_set_disposals"("tenant_id", "tyre_set_id");
CREATE INDEX "tyre_set_disposals_tenant_id_consent_document_id_idx" ON "tyre_set_disposals"("tenant_id", "consent_document_id");
-- One open or executed disposal per set; objected, cancelled and reverted rows stay as history.
CREATE UNIQUE INDEX "tyre_set_disposals_active_set_key" ON "tyre_set_disposals"("tenant_id", "tyre_set_id") WHERE "state" IN ('PENDING', 'DISPOSED');

ALTER TABLE "tyre_set_documents" ADD CONSTRAINT "tyre_set_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tyre_set_documents" ADD CONSTRAINT "tyre_set_documents_tenant_id_tyre_set_id_fkey" FOREIGN KEY ("tenant_id", "tyre_set_id") REFERENCES "tyre_sets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tyre_set_disposals" ADD CONSTRAINT "tyre_set_disposals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tyre_set_disposals" ADD CONSTRAINT "tyre_set_disposals_tenant_id_tyre_set_id_fkey" FOREIGN KEY ("tenant_id", "tyre_set_id") REFERENCES "tyre_sets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tyre_set_disposals" ADD CONSTRAINT "tyre_set_disposals_tenant_id_consent_document_id_fkey" FOREIGN KEY ("tenant_id", "consent_document_id") REFERENCES "tyre_set_documents"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
