-- AUT-2732 (ADR-0049 §6.1, §6.2, §9): versioned privacy declaration per controller legal entity and customer type.
-- Expand-only: new enum, two new tables, a nullable FK on signature_requests and a NOT VALID CHECK.

-- CreateEnum
CREATE TYPE "PrivacyTemplateVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateTable
CREATE TABLE "privacy_declaration_templates" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "customer_type" "CustomerType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "privacy_declaration_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privacy_declaration_template_versions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "PrivacyTemplateVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "requires_resign" BOOLEAN NOT NULL DEFAULT false,
    "notice_text_version" TEXT NOT NULL,
    "consent_text_version" TEXT NOT NULL,
    "pdf_file_name" TEXT NOT NULL,
    "pdf_size_bytes" INTEGER NOT NULL,
    "pdf_sha256" TEXT NOT NULL,
    "pdf_bytes" BYTEA NOT NULL,
    "field_manifest" JSONB NOT NULL DEFAULT '[]',
    "validation_result" JSONB,
    "published_at" TIMESTAMP(3),
    "published_by_user_id" TEXT,
    "retired_at" TIMESTAMP(3),
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "privacy_declaration_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "privacy_templates_tenant_id_uq" ON "privacy_declaration_templates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "privacy_templates_entity_type_uq" ON "privacy_declaration_templates"("tenant_id", "legal_entity_id", "customer_type");

-- CreateIndex
CREATE UNIQUE INDEX "privacy_template_versions_tenant_id_uq" ON "privacy_declaration_template_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "privacy_template_versions_number_uq" ON "privacy_declaration_template_versions"("template_id", "version_number");

-- CreateIndex
CREATE INDEX "privacy_template_versions_status_idx" ON "privacy_declaration_template_versions"("tenant_id", "template_id", "status");

-- AddForeignKey
ALTER TABLE "privacy_declaration_templates" ADD CONSTRAINT "privacy_templates_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_declaration_templates" ADD CONSTRAINT "privacy_templates_entity_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_declaration_template_versions" ADD CONSTRAINT "privacy_template_versions_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_declaration_template_versions" ADD CONSTRAINT "privacy_template_versions_template_fkey" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "privacy_declaration_templates"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_declaration_template_versions" ADD CONSTRAINT "privacy_declaration_template_versions_published_by_user_id_fkey" FOREIGN KEY ("published_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_declaration_template_versions" ADD CONSTRAINT "privacy_declaration_template_versions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_requests" ADD CONSTRAINT "signature_requests_privacy_version_fkey" FOREIGN KEY ("tenant_id", "privacy_template_version_id") REFERENCES "privacy_declaration_template_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraints (Prisma cannot express partial unique indexes, CHECKs or triggers).

-- At most one PUBLISHED version per template.
CREATE UNIQUE INDEX "privacy_template_versions_published_key"
  ON "privacy_declaration_template_versions" ("template_id")
  WHERE "status" = 'PUBLISHED';

-- Status and timestamps agree: PUBLISHED has published_at, RETIRED has published_at and retired_at, DRAFT neither.
ALTER TABLE "privacy_declaration_template_versions"
  ADD CONSTRAINT "privacy_template_versions_status_chk" CHECK (
    ("status" = 'DRAFT' AND "published_at" IS NULL AND "retired_at" IS NULL)
    OR ("status" = 'PUBLISHED' AND "published_at" IS NOT NULL AND "retired_at" IS NULL)
    OR ("status" = 'RETIRED' AND "published_at" IS NOT NULL AND "retired_at" IS NOT NULL)
  );

ALTER TABLE "privacy_declaration_template_versions"
  ADD CONSTRAINT "privacy_template_versions_manifest_chk" CHECK (jsonb_typeof("field_manifest") = 'array');

ALTER TABLE "privacy_declaration_template_versions"
  ADD CONSTRAINT "privacy_template_versions_sha256_chk" CHECK ("pdf_sha256" ~ '^[0-9a-f]{64}$');

-- A published or retired version never changes its content (not even for the owner or via SQL): only the status
-- may move PUBLISHED -> RETIRED (with retired_at). DRAFT may change freely and become PUBLISHED.
CREATE FUNCTION "privacy_template_version_immutable"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."template_id" IS DISTINCT FROM OLD."template_id"
     OR NEW."version_number" IS DISTINCT FROM OLD."version_number"
     OR NEW."requires_resign" IS DISTINCT FROM OLD."requires_resign"
     OR NEW."notice_text_version" IS DISTINCT FROM OLD."notice_text_version"
     OR NEW."consent_text_version" IS DISTINCT FROM OLD."consent_text_version"
     OR NEW."pdf_file_name" IS DISTINCT FROM OLD."pdf_file_name"
     OR NEW."pdf_size_bytes" IS DISTINCT FROM OLD."pdf_size_bytes"
     OR NEW."pdf_sha256" IS DISTINCT FROM OLD."pdf_sha256"
     OR NEW."pdf_bytes" IS DISTINCT FROM OLD."pdf_bytes"
     OR NEW."field_manifest" IS DISTINCT FROM OLD."field_manifest"
     OR NEW."published_at" IS DISTINCT FROM OLD."published_at"
     OR NEW."published_by_user_id" IS DISTINCT FROM OLD."published_by_user_id" THEN
    RAISE EXCEPTION 'privacy template version % is % and cannot be changed', OLD."id", OLD."status"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'RETIRED' AND NEW."status" IS DISTINCT FROM 'RETIRED' THEN
    RAISE EXCEPTION 'privacy template version % is RETIRED and cannot be reopened', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'PUBLISHED' AND NEW."status" NOT IN ('PUBLISHED', 'RETIRED') THEN
    RAISE EXCEPTION 'privacy template version % is PUBLISHED and cannot go back to DRAFT', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "privacy_template_version_immutable_trg"
  BEFORE UPDATE ON "privacy_declaration_template_versions"
  FOR EACH ROW EXECUTE FUNCTION "privacy_template_version_immutable"();

-- A privacy declaration request names its template version; no other kind does. NOT VALID keeps the expand-only
-- promise: rows written before this migration are not re-checked, every new row is.
ALTER TABLE "signature_requests"
  ADD CONSTRAINT "signature_requests_privacy_subject_chk"
  CHECK (("kind" = 'CUSTOMER_PRIVACY_DECLARATION') = ("privacy_template_version_id" IS NOT NULL)) NOT VALID;
