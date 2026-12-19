-- AUT-2727 (ADR-0049 §9): autosign signature layer, data model only. Expand-only: new enums, new tables, three
-- enum values and two nullable FK columns; no existing column or row changes. The new enum values are not used in
-- this migration (a new enum value cannot be used in the transaction that adds it).
-- No clear-text column for the API key or the signing URL: only api_key_envelope / signing_url_envelope.

-- CreateEnum
CREATE TYPE "SignatureProvider" AS ENUM ('AUTOSIGN');

-- CreateEnum
CREATE TYPE "SignatureRequestKind" AS ENUM ('WORKSHOP_ESTIMATE', 'CUSTOMER_PRIVACY_DECLARATION');

-- CreateEnum
CREATE TYPE "SignatureRequestChannel" AS ENUM ('TABLET', 'LINK_EMAIL', 'LINK_HANDOUT');

-- CreateEnum
CREATE TYPE "SignatureRequestStatus" AS ENUM ('PREPARING', 'SENT', 'PARTIALLY_SIGNED', 'SIGNED', 'EXPIRED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "SignatureRequestEventType" AS ENUM ('CREATED', 'DISPATCHED', 'LINK_QUEUED', 'REMINDED', 'OBSERVED', 'EVIDENCE_STORED', 'APPLIED', 'ACKNOWLEDGED', 'CANCELLED', 'FAILED', 'LATE_SIGNATURE', 'INTEGRITY_ALERT');

-- CreateEnum
CREATE TYPE "AutosignAuthScheme" AS ENUM ('BASIC');

-- AlterEnum
ALTER TYPE "CustomerConsentSource" ADD VALUE 'SIGNATURE';

-- AlterEnum
ALTER TYPE "EstimateApprovalChannel" ADD VALUE 'AUTOSIGN';

-- AlterEnum
ALTER TYPE "EstimateSendChannel" ADD VALUE 'AUTOSIGN';

-- AlterTable
ALTER TABLE "customer_consents" ADD COLUMN     "signature_request_id" TEXT;

-- AlterTable
ALTER TABLE "workshop_estimate_approvals" ADD COLUMN     "signature_request_id" TEXT;

-- CreateTable
CREATE TABLE "autosign_connections" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "site_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "base_url" TEXT NOT NULL,
    "api_user_id" TEXT NOT NULL,
    "api_key_envelope" TEXT NOT NULL,
    "auth_scheme" "AutosignAuthScheme" NOT NULL DEFAULT 'BASIC',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "enabled_kinds" "SignatureRequestKind"[] DEFAULT ARRAY[]::"SignatureRequestKind"[],
    "max_total_document_megabytes" INTEGER NOT NULL DEFAULT 10,
    "default_client_id_by_site" JSONB NOT NULL DEFAULT '{}',
    "initiator_name" TEXT,
    "initiator_address" TEXT,
    "last_sync_at" TIMESTAMP(3),
    "last_sync_outcome" TEXT,
    "paused_at" TIMESTAMP(3),
    "paused_reason" TEXT,
    "next_probe_at" TIMESTAMP(3),
    "retired_at" TIMESTAMP(3),
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "autosign_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signature_requests" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "provider" "SignatureProvider" NOT NULL DEFAULT 'AUTOSIGN',
    "connection_id" TEXT NOT NULL,
    "kind" "SignatureRequestKind" NOT NULL,
    "workshop_estimate_version_id" TEXT,
    "workshop_order_id" TEXT,
    "customer_id" TEXT NOT NULL,
    "privacy_template_version_id" TEXT,
    "channel" "SignatureRequestChannel" NOT NULL,
    "target_client_id" UUID,
    "recipient_email" TEXT,
    "status" "SignatureRequestStatus" NOT NULL DEFAULT 'PREPARING',
    "cancel_reason" TEXT,
    "external_folder_id" TEXT NOT NULL,
    "external_version_id" TEXT,
    "external_status" INTEGER,
    "document_sha256" TEXT NOT NULL,
    "signing_url_envelope" TEXT,
    "sent_at" TIMESTAMP(3),
    "last_observed_at" TIMESTAMP(3),
    "signed_at" TIMESTAMP(3),
    "signed_observed_at" TIMESTAMP(3),
    "signing_client_time" TIMESTAMP(3),
    "expired_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "late_signature_at" TIMESTAMP(3),
    "integrity_alert_at" TIMESTAMP(3),
    "signee_name" TEXT,
    "signee_email" TEXT,
    "signing_location" TEXT,
    "signing_client_id" TEXT,
    "signing_client_name" TEXT,
    "signing_client_time_zone" TEXT,
    "signed_pdf_bucket" TEXT,
    "signed_pdf_key" TEXT,
    "signed_pdf_generation" TEXT,
    "signed_pdf_sha256" TEXT,
    "evidence_key" TEXT,
    "evidence_sha256" TEXT,
    "dispatch_attempts" INTEGER NOT NULL DEFAULT 0,
    "next_dispatch_at" TIMESTAMP(3),
    "last_error_code" TEXT,
    "last_error_type" TEXT,
    "last_ack_status" TEXT,
    "last_acked_at" TIMESTAMP(3),
    "remind_count" INTEGER NOT NULL DEFAULT 0,
    "last_reminded_at" TIMESTAMP(3),
    "client_request_key" TEXT,
    "retain_until" TIMESTAMP(3),
    "legal_hold" BOOLEAN NOT NULL DEFAULT false,
    "row_version" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signature_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signature_request_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "signature_request_id" TEXT NOT NULL,
    "type" "SignatureRequestEventType" NOT NULL,
    "from_status" "SignatureRequestStatus",
    "to_status" "SignatureRequestStatus",
    "observation_key" TEXT,
    "external_status" INTEGER,
    "external_version_id" TEXT,
    "actor_user_id" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signature_request_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "autosign_connections_tenant_id_idx" ON "autosign_connections"("tenant_id");

-- CreateIndex
CREATE INDEX "autosign_connections_entity_idx" ON "autosign_connections"("tenant_id", "legal_entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "autosign_connections_tenant_id_uq" ON "autosign_connections"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "signature_requests_version_idx" ON "signature_requests"("tenant_id", "workshop_estimate_version_id", "created_at");

-- CreateIndex
CREATE INDEX "signature_requests_customer_idx" ON "signature_requests"("tenant_id", "customer_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "signature_requests_sync_idx" ON "signature_requests"("tenant_id", "connection_id", "status", "last_observed_at");

-- CreateIndex
CREATE INDEX "signature_requests_dispatch_idx" ON "signature_requests"("status", "next_dispatch_at");

-- CreateIndex
CREATE UNIQUE INDEX "signature_requests_tenant_id_uq" ON "signature_requests"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "signature_requests_folder_uq" ON "signature_requests"("tenant_id", "connection_id", "external_folder_id");

-- CreateIndex
CREATE UNIQUE INDEX "signature_requests_client_key_uq" ON "signature_requests"("tenant_id", "client_request_key");

-- CreateIndex
CREATE INDEX "signature_request_events_request_idx" ON "signature_request_events"("tenant_id", "signature_request_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "signature_request_events_tenant_id_uq" ON "signature_request_events"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "signature_request_events_observation_uq" ON "signature_request_events"("tenant_id", "signature_request_id", "observation_key");

-- CreateIndex
CREATE INDEX "customer_consents_signature_request_idx" ON "customer_consents"("tenant_id", "signature_request_id");

-- CreateIndex
CREATE INDEX "wea_signature_request_idx" ON "workshop_estimate_approvals"("tenant_id", "signature_request_id");

-- AddForeignKey
ALTER TABLE "customer_consents" ADD CONSTRAINT "customer_consents_signature_request_fkey" FOREIGN KEY ("tenant_id", "signature_request_id") REFERENCES "signature_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_estimate_approvals" ADD CONSTRAINT "wea_signature_request_fkey" FOREIGN KEY ("tenant_id", "signature_request_id") REFERENCES "signature_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "autosign_connections" ADD CONSTRAINT "autosign_connections_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "autosign_connections" ADD CONSTRAINT "autosign_connections_entity_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "autosign_connections" ADD CONSTRAINT "autosign_connections_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_site_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_entity_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_connection_fkey" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "autosign_connections"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_version_fkey" FOREIGN KEY ("tenant_id", "workshop_estimate_version_id") REFERENCES "workshop_estimate_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_order_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_customer_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_request_events" ADD CONSTRAINT "signature_request_events_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_request_events" ADD CONSTRAINT "signature_request_events_request_fkey" FOREIGN KEY ("tenant_id", "signature_request_id") REFERENCES "signature_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_request_events" ADD CONSTRAINT "signature_request_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written constraints (Prisma cannot express partial unique indexes or CHECKs).

-- At most one enabled, non-retired connection per (tenant, legal entity).
CREATE UNIQUE INDEX "autosign_connections_active_entity_key"
  ON "autosign_connections" ("tenant_id", "legal_entity_id")
  WHERE "enabled" AND "retired_at" IS NULL;

-- Base URL is HTTPS only (the SSRF guard in the client is the second line).
ALTER TABLE "autosign_connections"
  ADD CONSTRAINT "autosign_connections_base_url_https_chk" CHECK ("base_url" LIKE 'https://%');

-- Exactly one subject for a WORKSHOP_ESTIMATE request. The matching CHECK for CUSTOMER_PRIVACY_DECLARATION
-- (privacy_template_version_id) follows with the DSGVO issues, together with that FK.
ALTER TABLE "signature_requests"
  ADD CONSTRAINT "signature_requests_estimate_subject_chk"
  CHECK (("kind" = 'WORKSHOP_ESTIMATE') = ("workshop_estimate_version_id" IS NOT NULL));

-- One open request per estimate version.
CREATE UNIQUE INDEX "signature_requests_open_version_key"
  ON "signature_requests" ("tenant_id", "workshop_estimate_version_id")
  WHERE "workshop_estimate_version_id" IS NOT NULL
    AND "status" IN ('PREPARING', 'SENT', 'PARTIALLY_SIGNED');

-- One open privacy-declaration request per (customer, controller legal entity).
CREATE UNIQUE INDEX "signature_requests_open_privacy_key"
  ON "signature_requests" ("tenant_id", "customer_id", "legal_entity_id")
  WHERE "kind" = 'CUSTOMER_PRIVACY_DECLARATION'
    AND "status" IN ('PREPARING', 'SENT', 'PARTIALLY_SIGNED');
