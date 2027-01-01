---
title: "ADR-0003: Fiscal Lock Date Integrity"
date: "2026-04-12"
status: accepted
deciders: "Product Owner, Finance Team"
linear-project: "N/A"
linear-milestone: "N/A"
tags:
  - adr
  - finance
  - architecture
---

# ADR-0003: Fiscal Lock Date Integrity

## Status

**Accepted** — 2026-04-12 (Retroactive documentation of existing system)

**Amended** — AUT-2921 (product decision dated 19.12.2026): OWNER and ADMIN may move the lock date back through the separate action "unlock period". See [Unlocking a Period](#unlocking-a-period-aut-2921).

**Amended** — AUT-4900 (2027-01-01): a month is closed in two steps. While it is *in closing*, only accounting, admin and owner post; the final lock still stops everyone. See [A Month in Closing](#a-month-in-closing-aut-4900).

## Context

In accounting and enterprise resource planning (ERP) systems, allowing users to modify or insert financial transactions with historical dates creates severe compliance and reconciliation issues. Once a financial period (e.g., a month or quarter) is "closed" and reported to external authorities, the data for that period must become strictly immutable.

Auto Core Platform lacked a centralized mechanism to prevent backdated entries in core modules (Sales Invoices, Purchase Bills, Inventory Transactions). We needed a definitive architectural rule to protect historical data integrity.

## Decision

We introduced a global **Fiscal Lock Date** governed by the `FinanceSettings` singleton.

1. **Global Configuration:** The `FinanceSettings` database table (which is enforced to have only one row via application logic) contains a `lock_date` (DateTime) column.

2. **Backend Enforcement:** Any backend service that creates or modifies a date-bearing financial or inventory record must validate the record's fiscal date against `FinanceSettings.lock_date`. The following entities are subject to lock date validation:

   | Entity | Fiscal Date Field | Service Responsible |
   |--------|-------------------|---------------------|
   | `Invoice` | `invoice_date` | `invoices.service.ts` |
   | `PurchaseInvoice` | `invoice_date` | `purchase.service.ts` |
   | `InventoryTransaction` | `transaction_date` | `ledger.service.ts` |

   Entities that are pre-financial (e.g., `SalesOrder`, `PurchaseOrder`, `WorkshopOrder`) are **not** subject to lock date validation because they do not represent finalized financial commitments. However, the downstream entities they produce (invoices, ledger entries) are validated at the moment of creation.

3. **Immutability Rule:** If the record's fiscal date is less than or equal to (`<=`) the `lock_date`, the operation must be rejected with an **HTTP 422 (Unprocessable Entity)** error and a descriptive message (e.g., `"Cannot create invoice: date 2026-01-15 falls within the locked fiscal period ending 2026-01-31"`). We use 422 rather than 400 (the request is syntactically valid) or 403 (this is a business rule, not an authorization check).

4. **No UI Bypassing:** The frontend UI must never be trusted to enforce this rule alone. The rule is absolute at the API/Database layer. The UI may disable dates or show warnings for better UX, but the actual security boundary is the backend.

### Lock Date Advancement Rules

The fiscal lock date moves forward through the normal finance settings. It moves back only through "unlock period".

| Rule | Detail |
|------|--------|
| **Who can advance it** | Only users with the Finance Settings permission (currently any authenticated user with Settings access; a future Feature Spec may restrict this to a dedicated `FINANCE_ADMIN` role). Since AUT-2891, `finance.lock_date.advance` (OWNER, ADMIN, ACCOUNTING) also advances it through `PATCH /finance/settings/lock-date`, which changes nothing else. |
| **Direction** | A settings update (`PATCH /finance/settings`, `PATCH /finance/settings/lock-date`) may only move the lock date **forward**; an earlier date or `null` is rejected with `FISCAL_LOCK_DATE_CANNOT_REWIND`. Moving back is the separate action described below. |
| **Confirmation** | Advancing the lock date seals a period, so the frontend presents a confirmation dialog. The backend does not require a confirmation token for forward moves. |
| **Granularity** | The lock date is a specific calendar date (not a fiscal period). This allows flexible period closings (e.g., closing January while February remains open) without requiring a period-based calendar configuration. |

### Unlocking a Period (AUT-2921)

A lock date set too far ahead, or a document that still has to be corrected in a locked month, needs a way back.

| Rule | Detail |
|------|--------|
| **Who** | OWNER and ADMIN. Every other role is refused with HTTP 403 `FISCAL_PERIOD_UNLOCK_FORBIDDEN` (a DEMO session may be stopped earlier by the demo restriction). |
| **How** | `POST /finance/period-unlock` with an earlier date (or `null` to remove the lock) and a mandatory reason. A date that reopens nothing is rejected with 422 `FISCAL_PERIOD_UNLOCK_NOT_EARLIER`. |
| **Scope** | The chosen legal entity of the own tenant. |
| **Warning** | The dialog names the months that open again and lists accounting exports that already cover them (`GET /finance/period-unlock`). Existing export files are not changed. |
| **Trail** | An append-only audit entry: person, time, old date, new date, reason, legal entity. |

### A Month in Closing (AUT-4900)

Accounting still books the last documents of a month when everyone else should already be done with it. Each legal entity has a `closing_date` beside its `lock_date`:

| Step | Days | Who posts | Accounting export |
|------|------|-----------|-------------------|
| **Open** | after both dates | everyone with the right to the document | preview only |
| **In closing** | after `lock_date`, up to and including `closing_date` | persons with `finance.closing.post` (OWNER, ADMIN, ACCOUNTING) | preview only |
| **Locked** | up to and including `lock_date` | nobody | file allowed |

| Rule | Detail |
|------|--------|
| **One check** | `loadFiscalLock` in `fiscal-lock.helpers.ts` decides for every booking: the lock date applies to everyone, the later of both dates to a caller without the permission. Services never read the two dates themselves. |
| **Refusal** | HTTP 422 `FISCAL_PERIOD_IN_CLOSING` with the closing date; on a day up to `lock_date` it stays `FISCAL_PERIOD_LOCKED` with the lock date. Code that reacts to one reacts to both. |
| **Who counts as a person** | A member admitted by `PermissionGuard`. Jobs (also an import that runs later for a user), API keys, connectors and MCP agents never hold the permission, so the stricter date applies. |
| **Permission** | `finance.closing.post` gives no right to a document and never lifts `lock_date`. |
| **Setting it** | `PATCH /finance/settings/closing-date` with `finance.lock_date.advance`. It must be before today and after `lock_date`. The same people may move it back or remove it, because nothing was exported yet; that needs a reason. |
| **Race** | The date is written under the row lock on `finance_settings` that every booking takes, so a booking is either stored before or refused. |
| **Proposed posting dates** | Supplier bills and credits move to the first day that is open for this person. |
| **Register days** | Days without a closing do not stop the closing; they still stop the final lock. |
| **Final lock** | Moves an earlier `closing_date` along. |
| **Unlock** | The old lock date becomes the closing date unless that is later already, so the month opens for accounting only. |
| **Trail** | An append-only audit entry for setting, moving back and unlocking: person, time, old and new date, reason, legal entity. |

## Consequences

### Positive

- **Financial Compliance:** Ensures that once a period is closed by the finance team, no rogue transactions can be slipped in retroactively, guaranteeing report stability.
- **Data Confidence:** Builds trust with stakeholders that historical numbers will not silently drift.

### Negative

- **Rigidity:** A closed period accepts no edits. Users correct in the current open period (e.g., a reversing entry), or an OWNER or ADMIN unlocks the period with a reason.
- **Exports can become stale:** Bookings after an unlock are not in an export created before it.

### Neutral

- Requires every new feature that handles dates and financials to be explicitly wired up to check the active lock through `fiscal-lock.helpers.ts`. Feature Specs for such features must include a "Fiscal Impact" section confirming the lock date check is planned.
- The lock date comparison uses a date-only check (calendar day), not a timestamp. All fiscal date fields should be stored as date-only values or truncated to midnight before comparison.

## Alternatives Considered

| Option | Pros | Cons |
|--------|------|------|
| Soft/Warning Locks | Better UX for immediate mistake correction. | Violates strict accounting principles. Makes financial audits extremely difficult. |
| Role-Based Bypasses (Admin can bypass) | Flexibility for system administrators. | Security and compliance risk. An admin account compromise or mistake could invalidate closed periods. Still rejected for the final lock: AUT-2921 adds an explicit, logged unlock, not a silent bypass of the booking check. AUT-4900 lets roles post only *before* the final lock, in a month that is not exported yet. |
| Period-Based Locking (lock by fiscal period) | More granular; allows locking Q1 while Q2 remains open without calculating exact dates. | Requires a fiscal calendar configuration (period definitions, fiscal year start month). Over-engineered for current scale where a single date suffices. |
| Database-Level CHECK Constraints | Enforcement at the lowest possible layer; impossible to bypass from application code. | CHECK constraints cannot reference other tables (`FinanceSettings`). Would require a PostgreSQL trigger, which scatters business logic into the DB layer and produces opaque error messages. |

## References

- `apps/core-api/prisma/schema.prisma` (`FinanceSettings` model)
- `apps/core-api/src/finance/finance.service.ts`
- ADR-0002: `2026-04-12-ledger-based-inventory.md` — `InventoryTransaction` is a protected entity governed by the lock date
- ADR-0004: `2026-04-12-invoice-snapshotting.md` — invoice immutability after finalization is reinforced by the lock date preventing backdated invoice creation
- ADR-0005: `2026-04-12-deletion-policy-enforcement.md` — the "Forbidden" deletion strategy for `Invoice` and `InventoryTransaction` is motivated by the same fiscal immutability principle
- ADR-0009: `2026-04-12-sequential-document-numbering.md` — number assignment occurs inside the same transaction that validates the lock date
- ADR-0011: `2026-04-12-atomic-status-transition-guards.md` — the `updateMany` guard pattern protects the transitions that trigger lock date validation

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | N/A |
| Milestone | N/A |
| Issues | N/A |
