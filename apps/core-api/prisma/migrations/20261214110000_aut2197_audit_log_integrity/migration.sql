-- AUT-2197: audit_logs is append-only and hash-chained per tenant.
-- Rows are inserted unchained; the integrity job (audit_integrity_checks trigger) chains pending rows in a
-- READ COMMITTED statement under a per-tenant lock, so writers in any isolation level are never affected.
-- UPDATE/DELETE are rejected unless the transaction sets (documented purge/maintenance path, same flag as AUT-628):
--   SELECT set_config('acp.allow_purge', 'on', true);

ALTER TABLE "audit_logs" ADD COLUMN "chain_index" INTEGER;
ALTER TABLE "audit_logs" ADD COLUMN "prev_hash" TEXT;
ALTER TABLE "audit_logs" ADD COLUMN "hash" TEXT;

-- Canonical SHA-256 over every content column, the chain position and the previous hash.
CREATE FUNCTION audit_logs_compute_hash(r "audit_logs") RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws(E'\x1f',
    r."id", r."tenant_id", r."chain_index"::text, COALESCE(r."prev_hash", ''),
    r."entity_type", r."entity_id", COALESCE(r."entity_label", E'\x1e'),
    r."action"::text, COALESCE(r."actor_user_id", E'\x1e'), COALESCE(r."actor_email", E'\x1e'),
    COALESCE(r."actor_role", E'\x1e'), r."actor_type"::text, COALESCE(r."request_id", E'\x1e'),
    COALESCE(r."source", E'\x1e'), COALESCE(r."ip_address", E'\x1e'), COALESCE(r."user_agent", E'\x1e'),
    COALESCE(r."before"::text, E'\x1e'), COALESCE(r."after"::text, E'\x1e'), COALESCE(r."diff"::text, E'\x1e'),
    COALESCE(r."changed_fields"::text, E'\x1e'), COALESCE(r."redacted_fields"::text, E'\x1e'),
    to_char(r."occurred_at", 'YYYY-MM-DD"T"HH24:MI:SS.MS')
  ), 'UTF8')), 'hex')
$$;

-- Chain the existing rows (oldest first per tenant) before the triggers exist.
DO $$
DECLARE
  rec RECORD;
  cur_tenant TEXT := NULL;
  idx BIGINT := 0;
  prev TEXT := NULL;
BEGIN
  FOR rec IN SELECT "id", "tenant_id" FROM "audit_logs" ORDER BY "tenant_id", "occurred_at", "id" LOOP
    IF cur_tenant IS DISTINCT FROM rec."tenant_id" THEN
      cur_tenant := rec."tenant_id"; idx := 0; prev := NULL;
    END IF;
    idx := idx + 1;
    UPDATE "audit_logs" SET "chain_index" = idx, "prev_hash" = prev WHERE "id" = rec."id";
    UPDATE "audit_logs" a SET "hash" = audit_logs_compute_hash(a) WHERE a."id" = rec."id" RETURNING a."hash" INTO prev;
  END LOOP;
END $$;

CREATE UNIQUE INDEX "audit_logs_tenant_id_chain_index_key" ON "audit_logs"("tenant_id", "chain_index");

CREATE INDEX "audit_logs_pending_chain_idx" ON "audit_logs"("tenant_id") WHERE "chain_index" IS NULL;

CREATE FUNCTION audit_logs_reject_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER "audit_logs_append_only" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_mutation();

-- Chains the tenant's pending (unchained) rows, oldest first, under the per-tenant lock.
-- Must run in READ COMMITTED so that rows committed by concurrent writers are seen.
CREATE FUNCTION audit_logs_chain_pending(p_tenant_id TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  rec "audit_logs";
  last_index INTEGER;
  last_hash TEXT;
  previous_flag TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_logs:' || p_tenant_id, 0));
  SELECT "chain_index", "hash" INTO last_index, last_hash
    FROM "audit_logs" WHERE "tenant_id" = p_tenant_id AND "chain_index" IS NOT NULL
    ORDER BY "chain_index" DESC LIMIT 1;
  previous_flag := COALESCE(current_setting('acp.allow_purge', true), '');
  PERFORM set_config('acp.allow_purge', 'on', true);
  FOR rec IN SELECT * FROM "audit_logs" WHERE "tenant_id" = p_tenant_id AND "chain_index" IS NULL
             ORDER BY "occurred_at", "id" LOOP
    last_index := COALESCE(last_index, 0) + 1;
    rec."chain_index" := last_index;
    rec."prev_hash" := last_hash;
    last_hash := audit_logs_compute_hash(rec);
    UPDATE "audit_logs" SET "chain_index" = last_index, "prev_hash" = rec."prev_hash", "hash" = last_hash
      WHERE "id" = rec."id";
  END LOOP;
  PERFORM set_config('acp.allow_purge', previous_flag, true);
END $$;

-- Walks the chain after (p_from_index, p_from_hash) and reports the new head or the first break.
CREATE FUNCTION audit_logs_verify_chain(p_tenant_id TEXT, p_from_index INTEGER, p_from_hash TEXT)
RETURNS TABLE (verified_index INTEGER, verified_hash TEXT, broken_chain_index INTEGER, broken_reason TEXT)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  rec "audit_logs";
  expected_index INTEGER := p_from_index;
  expected_prev TEXT := p_from_hash;
BEGIN
  FOR rec IN SELECT * FROM "audit_logs" WHERE "tenant_id" = p_tenant_id AND "chain_index" > p_from_index
             ORDER BY "chain_index" LOOP
    expected_index := expected_index + 1;
    IF rec."chain_index" IS DISTINCT FROM expected_index THEN
      RETURN QUERY SELECT expected_index - 1, expected_prev, expected_index, 'GAP'::TEXT; RETURN;
    ELSIF rec."prev_hash" IS DISTINCT FROM expected_prev THEN
      RETURN QUERY SELECT expected_index - 1, expected_prev, rec."chain_index", 'LINK'::TEXT; RETURN;
    ELSIF rec."hash" IS DISTINCT FROM audit_logs_compute_hash(rec) THEN
      RETURN QUERY SELECT expected_index - 1, expected_prev, rec."chain_index", 'HASH'::TEXT; RETURN;
    END IF;
    expected_prev := rec."hash";
  END LOOP;
  RETURN QUERY SELECT expected_index, expected_prev, NULL::INTEGER, NULL::TEXT;
END $$;

-- Last integrity result per tenant. Writing the row (POST /audit-logs/integrity/check) runs the job inside the
-- database: chain pending rows, then verify incrementally from the stored head; a full re-walk runs when none
-- happened for a day or the last result was BROKEN. The application reads the result with plain typed queries.
CREATE TABLE "audit_integrity_checks" (
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "checked_entries" INTEGER NOT NULL DEFAULT 0,
    "first_broken_index" INTEGER,
    "broken_reason" TEXT,
    "verified_index" INTEGER NOT NULL DEFAULT 0,
    "verified_hash" TEXT,
    "full_checked_at" TIMESTAMP(3),
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_integrity_checks_pkey" PRIMARY KEY ("tenant_id")
);

ALTER TABLE "audit_integrity_checks" ADD CONSTRAINT "audit_integrity_checks_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE FUNCTION audit_integrity_checks_run() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  result RECORD;
  prev_index INTEGER := 0;
  prev_hash TEXT := NULL;
  prev_full TIMESTAMP;
  broken_index INTEGER;
  broken_why TEXT;
  run_full BOOLEAN := TRUE;
  now_utc TIMESTAMP := date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC');
BEGIN
  -- An upsert fires BEFORE INSERT for the proposed row even when the row exists; the real run is the UPDATE firing.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM "audit_integrity_checks" WHERE "tenant_id" = NEW."tenant_id") THEN
    RETURN NEW;
  END IF;
  PERFORM audit_logs_chain_pending(NEW."tenant_id");
  IF TG_OP = 'UPDATE' THEN
    prev_full := OLD."full_checked_at";
    run_full := OLD."status" <> 'OK' OR prev_full IS NULL OR prev_full < now_utc - INTERVAL '1 day';
    IF NOT run_full THEN
      prev_index := OLD."verified_index"; prev_hash := OLD."verified_hash";
    END IF;
  END IF;
  SELECT * INTO result FROM audit_logs_verify_chain(NEW."tenant_id", prev_index, prev_hash);
  broken_index := result.broken_chain_index;
  broken_why := result.broken_reason;
  IF broken_index IS NULL AND TG_OP = 'UPDATE' AND run_full AND result.verified_index < OLD."verified_index" THEN
    broken_index := result.verified_index + 1;
    broken_why := 'TRUNCATED';
  END IF;
  NEW."checked_at" := now_utc;
  NEW."checked_entries" := result.verified_index;
  NEW."first_broken_index" := broken_index;
  NEW."broken_reason" := broken_why;
  IF broken_index IS NULL THEN
    NEW."status" := 'OK';
    NEW."verified_index" := result.verified_index;
    NEW."verified_hash" := result.verified_hash;
    IF run_full THEN NEW."full_checked_at" := now_utc; END IF;
  ELSE
    NEW."status" := 'BROKEN';
    IF TG_OP = 'UPDATE' THEN
      NEW."verified_index" := OLD."verified_index"; NEW."verified_hash" := OLD."verified_hash";
      NEW."full_checked_at" := OLD."full_checked_at";
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "audit_integrity_checks_run" BEFORE INSERT OR UPDATE ON "audit_integrity_checks"
  FOR EACH ROW EXECUTE FUNCTION audit_integrity_checks_run();
