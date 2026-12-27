-- AUT-4499: Austria signs after an outage, Germany never does.
CREATE OR REPLACE FUNCTION guard_cash_movement()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  writable text[];
  once text;
  closing record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'cash movements are never deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."signing_state" <> 'DRAFT' OR NEW."closing_id" IS NOT NULL THEN
      RAISE EXCEPTION 'a cash movement starts as an open DRAFT' USING ERRCODE = 'check_violation';
    END IF;
    -- Waits for a closing that is being written for this register.
    PERFORM 1 FROM "cash_registers" WHERE "id" = NEW."register_id" FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM "cash_closings"
      WHERE "tenant_id" = NEW."tenant_id" AND "register_id" = NEW."register_id" AND "period_end" >= NEW."started_at"
    ) THEN
      RAISE EXCEPTION 'no movement can be added to a closed period' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- The tenant purge clears the self-reference of corrections before it deletes (as in AUT-1048).
  IF current_setting('acp.allow_purge', true) = 'on'
    AND NEW."corrects_movement_id" IS NULL
    AND (to_jsonb(NEW) - 'corrects_movement_id') = (to_jsonb(OLD) - 'corrects_movement_id') THEN
    RETURN NEW;
  END IF;

  IF ROW(NEW."id", NEW."tenant_id", NEW."site_id", NEW."register_id", NEW."country", NEW."number",
         NEW."idempotency_key", NEW."user_id", NEW."started_at", NEW."createdAt")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."tenant_id", OLD."site_id", OLD."register_id", OLD."country", OLD."number",
         OLD."idempotency_key", OLD."user_id", OLD."started_at", OLD."createdAt") THEN
    RAISE EXCEPTION 'identity of a cash movement never changes' USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."signing_state" = 'DRAFT' THEN
    IF NEW."closing_id" IS NOT NULL OR NEW."signing_state" NOT IN ('DRAFT', 'PENDING', 'CANCELLED', 'NOT_REQUIRED') THEN
      RAISE EXCEPTION 'a DRAFT cash movement becomes PENDING, CANCELLED or NOT_REQUIRED' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."signing_state" IN ('PENDING', 'NOT_REQUIRED') AND (
      SELECT COALESCE(SUM("amount"), 0) FROM "cash_movement_lines" WHERE "movement_id" = NEW."id"
    ) <> (
      SELECT COALESCE(SUM("amount"), 0) FROM "cash_movement_tenders" WHERE "movement_id" = NEW."id"
    ) THEN
      RAISE EXCEPTION 'lines and tenders of a cash movement differ' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."signing_state" = 'PENDING' THEN
    writable := ARRAY['signing_state', 'response_body', 'tse_data', 'error_text'];
    IF NEW."signing_state" NOT IN ('PENDING', 'SIGNED', 'UNSIGNED_TSE_FAILURE', 'UNSIGNED_REPLAY_PENDING') THEN
      RAISE EXCEPTION 'a PENDING cash movement becomes SIGNED or unsigned' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."signing_state" = 'UNSIGNED_REPLAY_PENDING' THEN
    -- Signed later: only the state, the answer and the closing are added. Amounts never change.
    writable := ARRAY['signing_state', 'response_body', 'error_text', 'closing_id'];
    IF NEW."signing_state" NOT IN ('UNSIGNED_REPLAY_PENDING', 'SIGNED') THEN
      RAISE EXCEPTION 'a waiting cash movement becomes SIGNED' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF OLD."signing_state" = 'UNSIGNED_TSE_FAILURE' THEN
    writable := ARRAY['closing_id', 'late_answer', 'late_answer_at'];
  ELSE
    writable := ARRAY['closing_id'];
  END IF;

  IF (to_jsonb(NEW) - writable - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - writable - 'updatedAt') THEN
    RAISE EXCEPTION 'cash movement is frozen in state %', OLD."signing_state" USING ERRCODE = 'check_violation';
  END IF;
  FOREACH once IN ARRAY writable LOOP
    IF once <> 'signing_state' AND to_jsonb(OLD) ->> once IS NOT NULL
       AND to_jsonb(NEW) -> once IS DISTINCT FROM to_jsonb(OLD) -> once THEN
      RAISE EXCEPTION 'cash movement column % is written once', once USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  IF NEW."closing_id" IS DISTINCT FROM OLD."closing_id" THEN
    SELECT "created_txid", "period_end" INTO closing FROM "cash_closings" WHERE "id" = NEW."closing_id";
    IF closing."created_txid" IS DISTINCT FROM txid_current() OR NEW."started_at" > closing."period_end" THEN
      RAISE EXCEPTION 'a closed day takes no further movement' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_replay_at_check"
  CHECK ("signing_state" <> 'UNSIGNED_REPLAY_PENDING' OR "country" = 'AT');
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_tse_failure_de_check"
  CHECK ("signing_state" <> 'UNSIGNED_TSE_FAILURE' OR "country" = 'DE');

-- When the outage of the signing provider was reported to FinanzOnline, and its end.
ALTER TABLE "register_outages"
  ADD COLUMN "reported_at" TIMESTAMP(3),
  ADD COLUMN "reported_manually" BOOLEAN,
  ADD COLUMN "end_reported_at" TIMESTAMP(3);
