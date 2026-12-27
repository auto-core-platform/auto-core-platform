-- AUT-4491: count the till and close the day.

-- While a count is running the register takes no new movement.
ALTER TABLE "cash_registers" ADD COLUMN "closing_started_at" TIMESTAMP(3),
ADD COLUMN "closing_user_id" TEXT;

ALTER TABLE "cash_closings" ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "approval_id" TEXT,
ADD COLUMN "terminal_total" DECIMAL(12,2),
ADD COLUMN "terminal_difference" DECIMAL(12,2),
ADD COLUMN "terminal_note" TEXT,
ADD COLUMN "terminal_resolved_at" TIMESTAMP(3),
ADD COLUMN "terminal_resolved_name" TEXT,
ADD COLUMN "terminal_resolution_note" TEXT;

CREATE UNIQUE INDEX "cash_closings_tenant_id_idempotency_key_key" ON "cash_closings"("tenant_id", "idempotency_key");

-- Set on the movements of a corrected payment kind of a day that is already closed.
ALTER TABLE "cash_movements" ADD COLUMN "takes_back_closing_id" TEXT;

CREATE INDEX "cash_movements_tenant_id_takes_back_closing_id_idx" ON "cash_movements"("tenant_id", "takes_back_closing_id");

-- A closing is written once; afterwards only its export state changes, and a terminal
-- difference is explained once.
CREATE OR REPLACE FUNCTION guard_cash_closing()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  writable text[] := ARRAY['export_state', 'updatedAt', 'terminal_resolved_at', 'terminal_resolved_name', 'terminal_resolution_note'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'cash closings are never deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW."created_txid" := txid_current();
    PERFORM 1 FROM "cash_registers" WHERE "id" = NEW."register_id" FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM "cash_closings"
      WHERE "tenant_id" = NEW."tenant_id" AND "register_id" = NEW."register_id" AND "period_end" > NEW."period_start"
    ) THEN
      RAISE EXCEPTION 'closing periods of a register do not overlap' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - writable) IS DISTINCT FROM (to_jsonb(OLD) - writable)
     OR (OLD."terminal_resolved_at" IS NOT NULL AND ROW(NEW."terminal_resolved_at", NEW."terminal_resolved_name", NEW."terminal_resolution_note")
         IS DISTINCT FROM ROW(OLD."terminal_resolved_at", OLD."terminal_resolved_name", OLD."terminal_resolution_note")) THEN
    RAISE EXCEPTION 'a closed day never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
