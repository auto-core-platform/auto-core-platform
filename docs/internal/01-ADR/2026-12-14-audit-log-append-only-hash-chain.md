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
- GDPR erasure of personal data inside `before`/`after`/`diff`: redaction already applies at write time; an erasure job would need the purge flag plus a re-chain step and is out of scope here.
- `scripts/purge-empty-vehicle-update-audits.ts` now fails (append-only); it was a one-off clean-up and would otherwise leave a chain gap.
