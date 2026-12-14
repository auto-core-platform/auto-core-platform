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
- **Hash chain per tenant:** a deferred (commit-time) trigger assigns `chain_index`, `prev_hash` and `hash` (SHA-256 over all content columns, the chain position and the previous hash). A per-tenant advisory lock, taken last at commit, serialises concurrent writers without deadlocking with business row locks. Existing rows were chained by the migration, oldest first.
- **Verification:** `audit_logs_verify_chain(tenant_id)` walks the chain and reports the first gap, broken link or hash mismatch. `GET /audit-logs/integrity` (OWNER/ADMIN) re-runs it and returns status, checked entry count and the retention period; the settings page shows the result. The check runs inside the database: writing the per-tenant row of `audit_integrity_checks` fires a trigger that calls the verifier and stores the result, so the application needs no raw SQL and the hash is defined in SQL only.
- **Retention:** entries are kept for at least 7 years (BAO §132) and no application code deletes them.
- **Limits:** a privileged database user who sets the purge flag can still rewrite rows and the chain. The chain makes ordinary manipulation detectable; revoking `UPDATE/DELETE` from the app role and anchoring the latest hash externally are follow-ups (Cloud SQL role setup was not verified).

## Open points

- Confirm the 7-year retention with management / tax advisor.
- GDPR erasure of personal data inside `before`/`after`/`diff`: redaction already applies at write time; an erasure job would need the purge flag plus a re-chain step and is out of scope here.
- `scripts/purge-empty-vehicle-update-audits.ts` now fails (append-only); it was a one-off clean-up and would otherwise leave a chain gap.
