-- AUT-2197: audit_logs is append-only and hash-chained per tenant.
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

-- New rows join the tenant's chain at COMMIT (deferred constraint trigger). The per-tenant advisory lock is taken
-- last, after all row locks of the transaction, so it cannot deadlock with business row locks.
CREATE FUNCTION audit_logs_chain_insert() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  cur "audit_logs";
  last_index INTEGER;
  last_hash TEXT;
  previous_flag TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_logs:' || NEW."tenant_id", 0));
  SELECT * INTO cur FROM "audit_logs" WHERE "id" = NEW."id";
  IF NOT FOUND OR cur."chain_index" IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT "chain_index", "hash" INTO last_index, last_hash
    FROM "audit_logs" WHERE "tenant_id" = NEW."tenant_id" AND "chain_index" IS NOT NULL
    ORDER BY "chain_index" DESC LIMIT 1;
  cur."chain_index" := COALESCE(last_index, 0) + 1;
  cur."prev_hash" := last_hash;
  cur."hash" := audit_logs_compute_hash(cur);
  previous_flag := COALESCE(current_setting('acp.allow_purge', true), '');
  PERFORM set_config('acp.allow_purge', 'on', true);
  UPDATE "audit_logs" SET "chain_index" = cur."chain_index", "prev_hash" = cur."prev_hash", "hash" = cur."hash"
    WHERE "id" = NEW."id";
  PERFORM set_config('acp.allow_purge', previous_flag, true);
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "audit_logs_chain_insert" AFTER INSERT ON "audit_logs"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION audit_logs_chain_insert();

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

-- Integrity check for one tenant: walks the chain in order and reports the first break.
CREATE FUNCTION audit_logs_verify_chain(p_tenant_id TEXT)
RETURNS TABLE (checked_entries BIGINT, broken_chain_index BIGINT, broken_reason TEXT)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  rec "audit_logs";
  expected_index BIGINT := 0;
  expected_prev TEXT := NULL;
  n BIGINT := 0;
BEGIN
  FOR rec IN SELECT * FROM "audit_logs" WHERE "tenant_id" = p_tenant_id ORDER BY "chain_index" LOOP
    expected_index := expected_index + 1;
    IF rec."chain_index" IS DISTINCT FROM expected_index THEN
      RETURN QUERY SELECT n, expected_index, 'GAP'::TEXT; RETURN;
    ELSIF rec."prev_hash" IS DISTINCT FROM expected_prev THEN
      RETURN QUERY SELECT n, rec."chain_index"::BIGINT, 'LINK'::TEXT; RETURN;
    ELSIF rec."hash" IS DISTINCT FROM audit_logs_compute_hash(rec) THEN
      RETURN QUERY SELECT n, rec."chain_index"::BIGINT, 'HASH'::TEXT; RETURN;
    END IF;
    expected_prev := rec."hash";
    n := n + 1;
  END LOOP;
  RETURN QUERY SELECT n, NULL::BIGINT, NULL::TEXT;
END $$;

-- Last integrity check per tenant. Every INSERT/UPDATE runs the verification inside the database,
-- so the application reads the result with plain typed queries (no raw SQL in application code).
CREATE TABLE "audit_integrity_checks" (
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "checked_entries" INTEGER NOT NULL DEFAULT 0,
    "first_broken_index" INTEGER,
    "broken_reason" TEXT,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_integrity_checks_pkey" PRIMARY KEY ("tenant_id")
);

ALTER TABLE "audit_integrity_checks" ADD CONSTRAINT "audit_integrity_checks_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE FUNCTION audit_integrity_checks_run() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
  result RECORD;
BEGIN
  SELECT * INTO result FROM audit_logs_verify_chain(NEW."tenant_id");
  NEW."checked_entries" := result.checked_entries;
  NEW."first_broken_index" := result.broken_chain_index;
  NEW."broken_reason" := result.broken_reason;
  NEW."status" := CASE WHEN result.broken_chain_index IS NULL THEN 'OK' ELSE 'BROKEN' END;
  NEW."checked_at" := date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC');
  RETURN NEW;
END $$;

CREATE TRIGGER "audit_integrity_checks_run" BEFORE INSERT OR UPDATE ON "audit_integrity_checks"
  FOR EACH ROW EXECUTE FUNCTION audit_integrity_checks_run();
