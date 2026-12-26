-- AUT-1084: immutable PDF archive of a dunning notice (bucket/key/generation/SHA-256).

ALTER TABLE "dunning_notices"
  ADD COLUMN "pdf_archive_bucket" TEXT,
  ADD COLUMN "pdf_archive_key" TEXT,
  ADD COLUMN "pdf_archive_generation" TEXT,
  ADD COLUMN "pdf_archive_sha256" VARCHAR(64),
  ADD COLUMN "pdf_generated_at" TIMESTAMP(3);

-- The archive columns are written together, once, on a notice that has none. Everything the AUT-1083 version of
-- this function protected stays protected.
CREATE OR REPLACE FUNCTION prevent_dunning_notice_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('acp.allow_purge', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."retain_until" >= CURRENT_DATE THEN
      RAISE EXCEPTION 'dunning_notices is retained until % (delete blocked)', OLD."retain_until"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF (to_jsonb(NEW) - 'customer_id' - 'cancelled_at' - 'cancel_reason' - 'cancelled_by_user_id'
        - 'sent_at' - 'sent_channel' - 'sent_by_user_id'
        - 'pdf_archive_bucket' - 'pdf_archive_key' - 'pdf_archive_generation' - 'pdf_archive_sha256'
        - 'pdf_generated_at')
      IS DISTINCT FROM
     (to_jsonb(OLD) - 'customer_id' - 'cancelled_at' - 'cancel_reason' - 'cancelled_by_user_id'
        - 'sent_at' - 'sent_channel' - 'sent_by_user_id'
        - 'pdf_archive_bucket' - 'pdf_archive_key' - 'pdf_archive_generation' - 'pdf_archive_sha256'
        - 'pdf_generated_at')
    OR (OLD."cancelled_at" IS NOT NULL AND (
      NEW."cancelled_at" IS DISTINCT FROM OLD."cancelled_at"
      OR NEW."cancel_reason" IS DISTINCT FROM OLD."cancel_reason"
      OR NEW."cancelled_by_user_id" IS DISTINCT FROM OLD."cancelled_by_user_id"
      OR NEW."sent_at" IS DISTINCT FROM OLD."sent_at"
      OR NEW."sent_channel" IS DISTINCT FROM OLD."sent_channel"
      OR NEW."sent_by_user_id" IS DISTINCT FROM OLD."sent_by_user_id"
    ))
    OR (NEW."cancelled_at" IS NULL AND (NEW."cancel_reason" IS NOT NULL OR NEW."cancelled_by_user_id" IS NOT NULL))
    OR (OLD."sent_at" IS NOT NULL AND (
      NEW."sent_at" IS DISTINCT FROM OLD."sent_at"
      OR NEW."sent_channel" IS DISTINCT FROM OLD."sent_channel"
      OR NEW."sent_by_user_id" IS DISTINCT FROM OLD."sent_by_user_id"
    ))
    OR (OLD."pdf_archive_key" IS NOT NULL AND (
      NEW."pdf_archive_bucket" IS DISTINCT FROM OLD."pdf_archive_bucket"
      OR NEW."pdf_archive_key" IS DISTINCT FROM OLD."pdf_archive_key"
      OR NEW."pdf_archive_generation" IS DISTINCT FROM OLD."pdf_archive_generation"
      OR NEW."pdf_archive_sha256" IS DISTINCT FROM OLD."pdf_archive_sha256"
      OR NEW."pdf_generated_at" IS DISTINCT FROM OLD."pdf_generated_at"
    ))
  THEN
    RAISE EXCEPTION 'dunning_notices is immutable (update blocked)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- Levels seeded with the former default texts repeated the letter's title and spoke of one invoice only. Emptied,
-- they print the neutral default intro; a text the tenant changed stays.
UPDATE "dunning_levels" SET "text_de" = ''
  WHERE "level" = 0 AND "text_de" = 'Zahlungserinnerung: Die Rechnung ist noch offen.';
UPDATE "dunning_levels" SET "text_en" = ''
  WHERE "level" = 0 AND "text_en" = 'Payment reminder: the invoice is still open.';
UPDATE "dunning_levels" SET "text_de" = ''
  WHERE "level" = 1 AND "text_de" = '1. Mahnung: Bitte begleichen Sie die offene Rechnung.';
UPDATE "dunning_levels" SET "text_en" = ''
  WHERE "level" = 1 AND "text_en" = '1st reminder: please settle the open invoice.';
UPDATE "dunning_levels" SET "text_de" = ''
  WHERE "level" = 2 AND "text_de" = '2. Mahnung: Bitte begleichen Sie die offene Rechnung.';
UPDATE "dunning_levels" SET "text_en" = ''
  WHERE "level" = 2 AND "text_en" = '2nd reminder: please settle the open invoice.';
UPDATE "dunning_levels" SET "text_de" = ''
  WHERE "level" = 3 AND "text_de" = '3. Mahnung: Bitte begleichen Sie die offene Rechnung.';
UPDATE "dunning_levels" SET "text_en" = ''
  WHERE "level" = 3 AND "text_en" = '3rd reminder: please settle the open invoice.';
