-- AUT-4647: custom fields of vehicles can be marked as personal data, but audit rows of `Vehicle` and `VEHICLE` kept
-- their values. Replace them by the marker of the field policy in before/after/diff; every other key stays.
-- audit_logs is hash-chained (AUT-2197), so each affected tenant with a valid chain is re-chained from the first
-- changed row, gets one maintenance row (counts and old head only) and loses its stored integrity result, so the next
-- check walks the whole chain. A chain that is already broken,
-- truncated or recomputed (it no longer matches the last checked head) is cleaned but never re-chained.
-- Idempotent: run it again after the rollout, because the old revision logs raw values until it stops (ADR-0048).
-- The external anchor (AUT-2668) of a re-chained tenant has to be renewed with `audit:redact-history --anchor-only`.
DO $$
DECLARE
  marker CONSTANT JSONB := '"[OMITTED]"'::jsonb;
  pair CONSTANT JSONB := jsonb_build_object('before', '[OMITTED]', 'after', '[OMITTED]');
  previous_flag TEXT := COALESCE(current_setting('acp.allow_purge', true), '');
  tenant RECORD;
  chain RECORD;
  rec "audit_logs";
  first_changed INTEGER;
  changed_rows INTEGER;
  rechained_rows INTEGER;
  head_matches BOOLEAN;
  intact BOOLEAN;
  last_hash TEXT;
BEGIN
  PERFORM set_config('acp.allow_purge', 'on', true);

  CREATE TEMP TABLE aut4647_rows ON COMMIT DROP AS
  SELECT "id", "tenant_id" FROM "audit_logs"
  WHERE "entity_type" IN ('Vehicle', 'VEHICLE')
    AND (
      ("before" ? 'custom_fields' AND "before" -> 'custom_fields' <> marker)
      OR ("after" ? 'custom_fields' AND "after" -> 'custom_fields' <> marker)
      OR ("diff" ? 'custom_fields' AND "diff" -> 'custom_fields' NOT IN (marker, pair))
    );

  FOR tenant IN SELECT DISTINCT "tenant_id" FROM aut4647_rows ORDER BY 1 LOOP
    PERFORM audit_logs_chain_pending(tenant."tenant_id");
    SELECT * INTO chain FROM audit_logs_verify_chain(tenant."tenant_id", 0, NULL);
    -- A truncated or fully recomputed chain walks without a break; only the head stored by the last check still
    -- shows it. The row at that position has to carry the stored hash (a missing row does not).
    head_matches := NOT EXISTS (
      SELECT 1 FROM "audit_integrity_checks" c
      LEFT JOIN "audit_logs" a ON a."tenant_id" = c."tenant_id" AND a."chain_index" = c."verified_index"
      WHERE c."tenant_id" = tenant."tenant_id" AND c."verified_index" > 0
        AND a."hash" IS DISTINCT FROM c."verified_hash");
    intact := chain.broken_chain_index IS NULL AND head_matches;

    SELECT min(a."chain_index"), count(*) INTO first_changed, changed_rows
    FROM "audit_logs" a JOIN aut4647_rows r ON r."id" = a."id"
    WHERE r."tenant_id" = tenant."tenant_id";

    UPDATE "audit_logs" a SET
      "before" = CASE WHEN a."before" ? 'custom_fields'
        THEN jsonb_set(a."before", '{custom_fields}', marker) ELSE a."before" END,
      "after" = CASE WHEN a."after" ? 'custom_fields'
        THEN jsonb_set(a."after", '{custom_fields}', marker) ELSE a."after" END,
      "diff" = CASE WHEN a."diff" ? 'custom_fields'
        THEN jsonb_set(a."diff", '{custom_fields}',
          CASE WHEN a."diff" -> 'custom_fields' ?| ARRAY['before', 'after'] THEN pair ELSE marker END)
        ELSE a."diff" END
    FROM aut4647_rows r
    WHERE r."id" = a."id" AND r."tenant_id" = tenant."tenant_id";

    -- The next check has to walk the whole chain: after a re-chain, and to report a break in a cleaned one.
    -- A stored head that does not match is evidence, so that check row stays.
    IF head_matches THEN
      DELETE FROM "audit_integrity_checks" WHERE "tenant_id" = tenant."tenant_id";
    END IF;
    CONTINUE WHEN NOT intact;

    SELECT "hash" INTO last_hash FROM "audit_logs"
    WHERE "tenant_id" = tenant."tenant_id" AND "chain_index" = first_changed - 1;
    IF NOT FOUND THEN last_hash := NULL; END IF;
    rechained_rows := 0;
    FOR rec IN SELECT * FROM "audit_logs"
               WHERE "tenant_id" = tenant."tenant_id" AND "chain_index" >= first_changed
               ORDER BY "chain_index" LOOP
      rec."prev_hash" := last_hash;
      last_hash := audit_logs_compute_hash(rec);
      UPDATE "audit_logs" SET "prev_hash" = rec."prev_hash", "hash" = last_hash WHERE "id" = rec."id";
      rechained_rows := rechained_rows + 1;
    END LOOP;

    INSERT INTO "audit_logs"
      ("id", "tenant_id", "entity_type", "entity_id", "action", "actor_type", "source", "after",
       "changed_fields", "redacted_fields")
    VALUES (gen_random_uuid()::text, tenant."tenant_id", 'AuditLog', tenant."tenant_id", 'UPDATE', 'SYSTEM',
      'AUDIT_HISTORY_REDACTION',
      jsonb_build_object('migration', 'aut4647', 'changedRows', changed_rows, 'rechainedRows', rechained_rows,
        'firstChangedChainIndex', first_changed, 'oldHeadIndex', chain.verified_index,
        'oldHeadHash', chain.verified_hash),
      '[]'::jsonb, '[]'::jsonb);
    PERFORM audit_logs_chain_pending(tenant."tenant_id");
  END LOOP;

  DROP TABLE aut4647_rows;
  PERFORM set_config('acp.allow_purge', previous_flag, true);
END $$;
