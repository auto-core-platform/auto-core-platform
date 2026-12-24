-- AUT-2952: service advisors request a credit note; accounting turns the request into a draft or rejects it.
CREATE TYPE "CreditNoteRequestStatus" AS ENUM ('OPEN', 'CONVERTED', 'REJECTED');

CREATE TABLE "credit_note_requests" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "status" "CreditNoteRequestStatus" NOT NULL DEFAULT 'OPEN',
    "mode" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "lines" JSONB,
    "total_gross" DECIMAL(10,2) NOT NULL,
    "requested_by_user_id" TEXT,
    "decided_by_user_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "credit_note_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "credit_note_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "credit_note_requests_tenant_id_site_id_status_createdAt_idx" ON "credit_note_requests"("tenant_id", "site_id", "status", "createdAt");
CREATE INDEX "credit_note_requests_tenant_id_invoice_id_idx" ON "credit_note_requests"("tenant_id", "invoice_id");
CREATE UNIQUE INDEX "credit_note_requests_tenant_id_id_key" ON "credit_note_requests"("tenant_id", "id");
CREATE UNIQUE INDEX "credit_note_requests_tenant_id_credit_note_id_key" ON "credit_note_requests"("tenant_id", "credit_note_id");
ALTER TABLE "credit_note_requests" ADD CONSTRAINT "credit_note_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_note_requests" ADD CONSTRAINT "credit_note_requests_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "credit_note_requests" ADD CONSTRAINT "credit_note_requests_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_note_requests" ADD CONSTRAINT "credit_note_requests_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "credit_note_requests" ADD CONSTRAINT "credit_note_requests_tenant_id_credit_note_id_fkey" FOREIGN KEY ("tenant_id", "credit_note_id") REFERENCES "credit_notes"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
