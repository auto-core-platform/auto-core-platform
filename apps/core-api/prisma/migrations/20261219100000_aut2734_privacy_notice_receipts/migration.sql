-- AUT-2734 (ADR-0049 §6.4, §9): privacy notice receipts written when a signed privacy declaration is applied, and the
-- outbox event type of the signing-link email. Expand-only: one enum, one table, one enum value.

-- CreateEnum
CREATE TYPE "CustomerPrivacyNoticeSource" AS ENUM ('SIGNATURE');

-- CreateTable
CREATE TABLE "customer_privacy_notice_receipts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "controller_legal_entity_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "template_version_id" TEXT NOT NULL,
    "notice_text_version" TEXT NOT NULL,
    "notice_sha256" TEXT NOT NULL,
    "language" VARCHAR(8) NOT NULL,
    "supplied_at" TIMESTAMP(3) NOT NULL,
    "source" "CustomerPrivacyNoticeSource" NOT NULL,
    "delivery_channel" "SignatureRequestChannel" NOT NULL,
    "signature_request_id" TEXT,
    "evidence" JSONB NOT NULL,
    "retain_until" TIMESTAMP(3),
    "legal_hold" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_privacy_notice_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "privacy_notice_receipts_tenant_id_uq" ON "customer_privacy_notice_receipts"("tenant_id", "id");

-- One receipt per signature request: applying the same request twice never doubles it.
CREATE UNIQUE INDEX "privacy_notice_receipts_request_uq" ON "customer_privacy_notice_receipts"("tenant_id", "signature_request_id");

-- CreateIndex
CREATE INDEX "privacy_notice_receipts_customer_idx" ON "customer_privacy_notice_receipts"("tenant_id", "customer_id", "controller_legal_entity_id", "supplied_at");

-- AddForeignKey
ALTER TABLE "customer_privacy_notice_receipts" ADD CONSTRAINT "privacy_notice_receipts_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "customer_privacy_notice_receipts" ADD CONSTRAINT "privacy_notice_receipts_controller_fkey" FOREIGN KEY ("tenant_id", "controller_legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "customer_privacy_notice_receipts" ADD CONSTRAINT "privacy_notice_receipts_customer_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "customer_privacy_notice_receipts" ADD CONSTRAINT "privacy_notice_receipts_version_fkey" FOREIGN KEY ("tenant_id", "template_version_id") REFERENCES "privacy_declaration_template_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "customer_privacy_notice_receipts" ADD CONSTRAINT "privacy_notice_receipts_request_fkey" FOREIGN KEY ("tenant_id", "signature_request_id") REFERENCES "signature_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraints (Prisma cannot express CHECKs or triggers).
ALTER TABLE "customer_privacy_notice_receipts"
  ADD CONSTRAINT "privacy_notice_receipts_sha256_chk" CHECK ("notice_sha256" ~ '^[0-9a-f]{64}$');

-- Append-only: a receipt never changes. Only the retention columns may move (retention stamping, legal hold).
CREATE FUNCTION "privacy_notice_receipt_append_only"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."controller_legal_entity_id" IS DISTINCT FROM OLD."controller_legal_entity_id"
     OR NEW."customer_id" IS DISTINCT FROM OLD."customer_id"
     OR NEW."template_version_id" IS DISTINCT FROM OLD."template_version_id"
     OR NEW."notice_text_version" IS DISTINCT FROM OLD."notice_text_version"
     OR NEW."notice_sha256" IS DISTINCT FROM OLD."notice_sha256"
     OR NEW."language" IS DISTINCT FROM OLD."language"
     OR NEW."supplied_at" IS DISTINCT FROM OLD."supplied_at"
     OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."delivery_channel" IS DISTINCT FROM OLD."delivery_channel"
     OR NEW."signature_request_id" IS DISTINCT FROM OLD."signature_request_id"
     OR NEW."evidence" IS DISTINCT FROM OLD."evidence"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'customer_privacy_notice_receipts is append-only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "privacy_notice_receipt_append_only_trg"
  BEFORE UPDATE ON "customer_privacy_notice_receipts"
  FOR EACH ROW EXECUTE FUNCTION "privacy_notice_receipt_append_only"();

-- The signing-link email of a privacy declaration (outbox event type).
ALTER TYPE "NotificationEventType" ADD VALUE 'CUSTOMER_PRIVACY_DECLARATION_SIGNATURE_LINK';
