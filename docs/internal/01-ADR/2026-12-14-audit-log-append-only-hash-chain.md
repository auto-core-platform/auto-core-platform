---
title: "ADR-0048: Audit Log Is Append-Only and Hash-Chained"
date: "2026-12-14"
status: proposed
deciders: "Engineering Team"
tags:
  - adr
  - audit
  - security
  - gdpr
---

# ADR-0048: Audit Log Is Append-Only and Hash-Chained

## Status

**Proposed — 2026-12-14** (AUT-2197). Retention period and GDPR handling need sign-off from management / data-protection (see Open points).

## Context

`audit_logs` was an ordinary table: anyone with database access, or a buggy purge routine, could change or delete entries without a trace. Management uses the log as evidence (tax audit, employee disputes, GDPR access requests), and the page said nothing about retention or integrity.

## Decision

- **Append-only:** a row trigger rejects `UPDATE` and `DELETE` on `audit_logs`. The only documented path is a transaction that sets `acp.allow_purge = 'on'` (the flag of AUT-628, used by test cleanup / `cleanDb`). No application code sets it.
- **Hash chain per tenant:** rows are inserted unchained, so writers in any transaction isolation level are never affected. The integrity job chains pending rows (oldest first) under a per-tenant advisory lock in its own READ COMMITTED statement: `chain_index`, `prev_hash` and `hash` (SHA-256 over all content columns, the chain position and the previous hash). Existing rows were chained by the migration. A row that is edited before it is chained (a short window) is chained as edited; a privileged DB user could also do that.
- **Integrity job:** `POST /audit-logs/integrity/check` (OWNER/ADMIN) writes the per-tenant row of `audit_integrity_checks`; a trigger chains pending rows and verifies in SQL (`audit_logs_verify_chain`, the only hash definition). The check is incremental from the stored verified head, with a full re-walk once a day and after a BROKEN result; a full walk also reports a shrunken chain (TRUNCATED). `GET /audit-logs/integrity` only returns the stored result (status, entry count, check time, retention) and never walks the chain. The settings page reads it and triggers the check once per visit when none ran yet or the last is older than an hour. A scheduled run for all tenants is a follow-up.
- **Retention:** entries are kept for at least 7 years (BAO §132) and no application code deletes them.
- **Limits:** a privileged database user who sets the purge flag can still rewrite rows and the chain. The chain makes ordinary manipulation detectable; revoking `UPDATE/DELETE` from the app role and anchoring the latest hash externally are follow-ups (Cloud SQL role setup was not verified).

## Open points

- Confirm the 7-year retention with management / tax advisor.
- GDPR erasure of personal data inside `before`/`after`/`diff`: redaction applies at write time (AUT-2667); existing rows are cleaned once per tenant by the maintenance script below (AUT-2666).
- `scripts/purge-empty-vehicle-update-audits.ts` now fails (append-only); it was a one-off clean-up and would otherwise leave a chain gap.

## Maintenance: one-off redaction of existing rows (AUT-2666)

`apps/core-api/scripts/redact-audit-log-history.ts` (`npm run audit:redact-history -w core-api`) applies the current field policy to rows written before it and re-chains the tenant. It is a CLI only: no endpoint, no scheduler, nothing in `src/` imports it, and it never deletes a row.

- **Order:** the read mask for erased customers (AUT-2665) is live first. Run on QA first (dry run, then real run); production only with Dejan's explicit approval, after the backup/PITR window question is answered (backups keep old values until their window ends).
- **Dry run (default):** `--tenant <id>` reports the number of rows to change, the affected `{entityType, entityId}` pairs and the head before; it writes nothing (the transaction is rolled back).
- **Real run:** `AUDIT_REDACTION_CONFIRM=<tenantId>` and `--execute --operator <actor id>` (an id, never a name or e-mail). One transaction under the tenant's audit advisory lock: abort if the chain is already broken; replace values by the marker and set `entity_label` to null; recompute `prev_hash`/`hash` from the first changed row to the head; append ONE row (`source = AUDIT_HISTORY_REDACTION`, ids and counts plus the old head index and hash); replace the tenant's `audit_integrity_checks` row so the trigger re-walks the whole chain; roll back unless it is OK.
- **Report (JSON on stdout):** head before and after (index, hash, status), changed rows, entities, maintenance row id.
- **Anchor:** after the commit the new head is appended to the external anchor store (`AUDIT_ANCHOR_BUCKET` must be configured, otherwise `--execute` refuses to start). Older anchors of the tenant no longer match the re-chained rows; only the newest anchor is compared.
- **Anchor check first:** before touching anything the script compares the newest external anchor with the stored row hash (same rule as the integrity view). The status (`NONE`/`OK`/`MISMATCH`/`UNAVAILABLE`/`NOT_CONFIGURED`, index, hash) is part of `before` in the dry run and the real run. A real run aborts on `MISMATCH` (the chain may have been recomputed) and when the store cannot be read.
- **Recovery if anchoring fails after the commit:** the script prints the full report (changed rows, entities, old and new head) to stdout together with the error and exits non-zero; keep that output. The database is re-chained but the newest anchor is stale. A plain second `--execute` is refused on purpose (MISMATCH), there is no implicit retry. Run `AUDIT_REDACTION_CONFIRM=<tenantId> npm run audit:redact-history -w core-api -- --tenant <id> --anchor-only --expect-head <index>:<hash>` with the head from that report. It writes no audit row; it requires a valid chain, that the row at `<index>` has `<hash>` and is the maintenance row, and that the newest anchor is not newer than the head that run replaced. This also covers tenants that had no anchor (`NONE`) or an anchor before the first changed row (`OK`). An anchor already present at that index must carry the same hash.
- The dry run also builds the anchor store: with `STORAGE_DRIVER=local`, `STORAGE_LOCAL_ROOT` must be set.
- A second run without such a leftover changes nothing and adds no row.
- QA run: record duration and row count (every row from the first change to the head is rewritten while the tenant lock is held; integrity checks wait) to plan the production window.

## Migration: vehicle custom fields (AUT-4647)

`20270104130000_aut4647_audit_vehicle_custom_fields` replaces stored `custom_fields` values of `Vehicle`/`VEHICLE` rows by the marker during the deploy. Tenants with a valid chain are re-chained from the first changed row, get one `AUDIT_HISTORY_REDACTION` row (counts, old head index and hash) and lose the stored integrity result, so the next check walks the whole chain. A chain that is already broken, or no longer matches the head stored by the last check (truncated or recomputed), is cleaned but not re-chained.

Deploy steps, in this order:

1. **Before the deploy**, where `AUDIT_ANCHOR_BUCKET` is configured: note the anchor status of every tenant (integrity view). A tenant that already reports `MISMATCH` must not be re-anchored.
2. **After the rollout, mandatory:** `migrate-db` runs before `deploy-cloud-run`, so the old revision keeps logging raw values until it stops. Once it serves no traffic, run the same SQL again (it is idempotent): `psql "<direct database url>" -v ON_ERROR_STOP=1 -f apps/core-api/prisma/migrations/20270104130000_aut4647_audit_vehicle_custom_fields/migration.sql`
3. **Proof**, has to return 0:
   ```sql
   SELECT count(*) FROM audit_logs WHERE entity_type IN ('Vehicle', 'VEHICLE') AND (
     ("before" ? 'custom_fields' AND "before" -> 'custom_fields' <> '"[OMITTED]"')
     OR ("after" ? 'custom_fields' AND "after" -> 'custom_fields' <> '"[OMITTED]"')
     OR ("diff" ? 'custom_fields' AND "diff" -> 'custom_fields' NOT IN
       ('"[OMITTED]"', '{"before": "[OMITTED]", "after": "[OMITTED]"}')));
   ```
4. **Only then re-anchor**, where `AUDIT_ANCHOR_BUCKET` is configured: the old anchor of a re-chained tenant reports `MISMATCH` until the new head is anchored. Use the newest maintenance row per tenant (step 2 can add a second one): `SELECT DISTINCT ON (tenant_id) tenant_id, chain_index, hash FROM audit_logs WHERE "after" ->> 'migration' = 'aut4647' ORDER BY tenant_id, chain_index DESC`, then `AUDIT_REDACTION_CONFIRM=<tenantId> npm run audit:redact-history -w core-api -- --tenant <id> --anchor-only --expect-head <index>:<hash>`. An integrity check never advances a mismatching anchor.
