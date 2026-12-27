-- AUT-4495: transfer of closings to the DSFinV-K API and archive of TSE export and DSFinV-K file. Expand-only.

ALTER TABLE "cash_closings"
  ADD COLUMN "export_error" TEXT,
  ADD COLUMN "export_attempted_at" TIMESTAMP(3),
  ADD COLUMN "export_ref" TEXT;

-- The transfer columns may change after the closing is written; everything else stays frozen.
CREATE OR REPLACE FUNCTION guard_cash_closing()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  writable text[] := ARRAY['export_state', 'export_error', 'export_attempted_at', 'export_ref', 'updatedAt', 'terminal_resolved_at', 'terminal_resolved_name', 'terminal_resolution_note'];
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

CREATE TYPE "GermanArchiveKind" AS ENUM ('TSE', 'DSFINVK');
CREATE TYPE "GermanArchiveState" AS ENUM ('REQUESTED', 'READY', 'FAILED');

CREATE TABLE "german_register_archives" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "site_id" TEXT,
    "kind" "GermanArchiveKind" NOT NULL,
    "scope" TEXT NOT NULL,
    "month" TEXT,
    "from_day" TEXT,
    "to_day" TEXT,
    "provider_export_id" TEXT,
    "state" "GermanArchiveState" NOT NULL DEFAULT 'REQUESTED',
    "failure" TEXT,
    "failed_at" TIMESTAMP(3),
    "content" BYTEA,
    "sha256" TEXT,
    "ready_at" TIMESTAMP(3),
    "requested_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "german_register_archives_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "german_register_archives_tenant_id_id_key" ON "german_register_archives"("tenant_id", "id");
CREATE UNIQUE INDEX "german_register_archives_tenant_id_kind_scope_month_key" ON "german_register_archives"("tenant_id", "kind", "scope", "month");
CREATE INDEX "german_register_archives_tenant_id_legal_entity_id_createdA_idx" ON "german_register_archives"("tenant_id", "legal_entity_id", "createdAt");

ALTER TABLE "german_register_archives" ADD CONSTRAINT "german_register_archives_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- An archived file is written once and never changed or deleted.
CREATE FUNCTION guard_german_register_archive()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."state" = 'READY' AND current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'an archived register export never changes' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."state" = 'READY' THEN
    RAISE EXCEPTION 'an archived register export never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "german_register_archives_guard"
BEFORE UPDATE OR DELETE ON "german_register_archives"
FOR EACH ROW
EXECUTE FUNCTION guard_german_register_archive();
