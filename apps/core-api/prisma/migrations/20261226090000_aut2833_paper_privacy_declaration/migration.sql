-- AUT-2833: a privacy declaration signed on paper. Expand-only: enum values, nullable columns, checks and the
-- append-only trigger extended to the new columns. The checks compare as text because a new enum value cannot be
-- used in the transaction that adds it.

-- AlterEnum
ALTER TYPE "CustomerPrivacyNoticeSource" ADD VALUE 'PAPER';
ALTER TYPE "CustomerConsentSource" ADD VALUE 'PAPER';

-- AlterTable
ALTER TABLE "customer_privacy_notice_receipts"
  ALTER COLUMN "delivery_channel" DROP NOT NULL,
  ADD COLUMN "paper_storage_bucket" TEXT,
  ADD COLUMN "paper_storage_key" TEXT,
  ADD COLUMN "paper_sha256" TEXT,
  ADD COLUMN "paper_filename" TEXT,
  ADD COLUMN "paper_content_type" TEXT,
  ADD COLUMN "recorded_by_user_id" TEXT,
  ADD COLUMN "recorded_by_name" TEXT,
  ADD COLUMN "paper_purged_at" TIMESTAMP(3);

ALTER TABLE "customer_privacy_notice_receipts"
  ADD CONSTRAINT "privacy_notice_receipts_channel_chk"
    CHECK ("source"::text <> 'SIGNATURE' OR "delivery_channel" IS NOT NULL),
  ADD CONSTRAINT "privacy_notice_receipts_paper_chk"
    CHECK ("source"::text <> 'PAPER' OR (
      "paper_sha256" ~ '^[0-9a-f]{64}$'
      AND "recorded_by_user_id" IS NOT NULL
      AND (
        ("paper_purged_at" IS NULL
          AND "paper_storage_bucket" IS NOT NULL
          AND "paper_storage_key" IS NOT NULL
          AND "paper_filename" IS NOT NULL
          AND "paper_content_type" IS NOT NULL)
        OR ("paper_purged_at" IS NOT NULL
          AND "paper_storage_bucket" IS NULL
          AND "paper_storage_key" IS NULL
          AND "paper_filename" IS NULL
          AND "paper_content_type" IS NULL)
      )
    ));

-- Replaces the function of 20261224130000_aut2821_customer_merge and keeps its rule: customer_id may only follow a
-- recorded merge.
-- The one change to a stored scan: the retention purge removes the pointer to the deleted object, once, and never
-- under a legal hold. The hash and the recording person stay as proof.
CREATE OR REPLACE FUNCTION "privacy_notice_receipt_append_only"() RETURNS trigger AS $$
DECLARE
  clearing BOOLEAN;
BEGIN
  clearing := OLD."paper_purged_at" IS NULL
    AND NEW."paper_purged_at" IS NOT NULL
    AND NOT OLD."legal_hold"
    AND NEW."paper_storage_bucket" IS NULL
    AND NEW."paper_storage_key" IS NULL
    AND NEW."paper_filename" IS NULL
    AND NEW."paper_content_type" IS NULL;
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."controller_legal_entity_id" IS DISTINCT FROM OLD."controller_legal_entity_id"
     OR (NEW."customer_id" IS DISTINCT FROM OLD."customer_id" AND NOT EXISTS (
       SELECT 1 FROM "customer_merges" m
       WHERE m."tenant_id" = OLD."tenant_id"
         AND m."source_customer_id" = OLD."customer_id"
         AND m."target_customer_id" = NEW."customer_id"))
     OR NEW."template_version_id" IS DISTINCT FROM OLD."template_version_id"
     OR NEW."notice_text_version" IS DISTINCT FROM OLD."notice_text_version"
     OR NEW."notice_sha256" IS DISTINCT FROM OLD."notice_sha256"
     OR NEW."language" IS DISTINCT FROM OLD."language"
     OR NEW."supplied_at" IS DISTINCT FROM OLD."supplied_at"
     OR NEW."source" IS DISTINCT FROM OLD."source"
     OR NEW."delivery_channel" IS DISTINCT FROM OLD."delivery_channel"
     OR NEW."signature_request_id" IS DISTINCT FROM OLD."signature_request_id"
     OR NEW."paper_sha256" IS DISTINCT FROM OLD."paper_sha256"
     OR (NOT clearing AND (
       NEW."paper_storage_bucket" IS DISTINCT FROM OLD."paper_storage_bucket"
       OR NEW."paper_storage_key" IS DISTINCT FROM OLD."paper_storage_key"
       OR NEW."paper_filename" IS DISTINCT FROM OLD."paper_filename"
       OR NEW."paper_content_type" IS DISTINCT FROM OLD."paper_content_type"
       OR NEW."paper_purged_at" IS DISTINCT FROM OLD."paper_purged_at"
     ))
     OR NEW."recorded_by_user_id" IS DISTINCT FROM OLD."recorded_by_user_id"
     OR NEW."recorded_by_name" IS DISTINCT FROM OLD."recorded_by_name"
     OR NEW."evidence" IS DISTINCT FROM OLD."evidence"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'customer_privacy_notice_receipts is append-only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
