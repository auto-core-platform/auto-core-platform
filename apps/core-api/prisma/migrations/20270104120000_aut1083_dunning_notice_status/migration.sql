-- AUT-1083: dunning notice lifecycle APPROVED -> SENT -> CANCELLED (status derived from the timestamps).

CREATE TYPE "DunningSendChannel" AS ENUM ('POST', 'IN_PERSON', 'EXTERNAL_EMAIL', 'ACP_EMAIL');

ALTER TABLE "dunning_notices"
  ADD COLUMN "sent_at" TIMESTAMP(3),
  ADD COLUMN "sent_channel" "DunningSendChannel",
  ADD COLUMN "sent_by_user_id" TEXT,
  ADD COLUMN "cancel_reason" VARCHAR(500),
  ADD COLUMN "cancelled_by_user_id" TEXT;

-- Sending and cancelling are each written once; a cancelled notice can no longer be sent. Everything else stays
-- immutable and delete-protected (AUT-1082).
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
        - 'sent_at' - 'sent_channel' - 'sent_by_user_id')
      IS DISTINCT FROM
     (to_jsonb(OLD) - 'customer_id' - 'cancelled_at' - 'cancel_reason' - 'cancelled_by_user_id'
        - 'sent_at' - 'sent_channel' - 'sent_by_user_id')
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
  THEN
    RAISE EXCEPTION 'dunning_notices is immutable (update blocked)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
