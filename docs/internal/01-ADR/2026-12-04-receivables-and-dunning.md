---
title: "ADR-0043: Receivables (Open Items) and Dunning Contract"
date: "2026-12-04"
status: proposed
deciders: "ACP Accounting (accounting-module owner, delegated by Dejan Dosenovic)"
linear-issue: "https://linear.app/auto-core-platform/issue/AUT-1073"
tags: [adr, finance, receivables, dunning]
---

# ADR-0043: Receivables (Open Items) and Dunning Contract

## Status

**Proposed (2026-12-04).** Set to *accepted* after the accounting-module owner (ACP Accounting) confirms. Legal gate met: Memo 16 (ACP Legal Researcher, 2026-11-26) and the binding ACP Accounting decisions of 2026-11-26. The feature contract is [receivables-and-dunning](../02-Feature-Specs/Finance/receivables-and-dunning.md); this ADR records the decisions and why.

## Context

Balance logic started inside bank reconciliation ([ADR-0040](2026-11-18-bank-reconciliation.md)). Nothing defined which invoice statuses are open, how pending payments, overpayments and fees count, or when an invoice is due. Open-item (OP) lists and dunning (AUT-1074…AUT-1086) need one contract so they do not each invent a balance. Three code facts drove the decisions (ticket analysis on `d82d67125`):

- `invoice-snapshot-commit.service.ts` computed dates with `seller.payment_terms_days ?? 0`, and `persistV2Snapshot` overwrites `due_date`. A LegalEntity without terms gave due date = invoice date, so the invoice was overdue at once and dunnable.
- `FINALIZED` invoices (vehicle sale, sales orders) were excluded from bank matching and the cash desk, although they are receivable.
- Bank undo compares the invoice revision including `updatedAt` (`bank-allocation.service.ts`), so any dunning write to `Invoice` would break undo.

Checked on `main` 09c9b44 (2026-12-04): the shared balance function exists (AUT-1074, `finance/receivables/invoice-balance.ts`); the `?? 0` fallback is gone and terms are mandatory (AUT-1088, 422 `INVOICE_PAYMENT_TERMS_MISSING`); bank matching accepts `FINALIZED` (AUT-1078). The cash desk still accepts only `ISSUED` workshop invoices. The spec's "Code status" section lists the details.

## Decision

1. **One balance function** returns `{gross, credited, paid, pending, outstanding (>= 0), signedBalance}`. Bank, cash desk, OP list and dunning all use it (AUT-1074, implemented). Builds on the balance rule in [ADR-0040](2026-11-18-bank-reconciliation.md).
2. **Open-capable statuses are `ISSUED` and `FINALIZED`** (ACP Accounting decision 6). `PAID` with balance != 0 appears only as a hint.
3. **PENDING/UNKNOWN payments are not subtracted** and are flagged "payment under review". Overpayment is a negative `signedBalance`; no offsetting between invoices.
4. **Aging buckets** (not due, 1–30, 31–60, 61–90, >90 days) use the Europe/Vienna calendar day.
5. **Flags (decision 7).** The OP list has no flag (core, read-only). Dunning sits behind `FinanceSettings.dunning_enabled`, default off.
6. **Fees and interest (decision 9)** appear only on the dunning letter. They are never booked, never in the accounting export ([ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md)), never in the OP balance. Default interest is out of MVP.
7. **Dunning state, level and block live in a separate table** (`InvoiceDunningState`), not on `Invoice`.
8. **Permissions** follow the [ADR-0034](2026-11-02-custom-tenant-roles.md) catalogue pattern: `finance.receivables.read`, `finance.dunning.read|run|approve|settings.update|block.update`.
9. **Due date is never empty (decision 8).** LegalEntity payment terms become mandatory, and invoice commit is guarded: no null `due_date`, none silently equal to the invoice date because terms are missing. The `?? 0` fallback is removed (AUT-1088); an explicit 0-day term stays possible. Bill-to customer terms win over the LegalEntity value (AUT-638, open).
10. **Legal rules** (Vorgaben 1–9: fee limits, letter content, tax, retention, email) are binding and listed with statute sections in the spec.
11. **Lists** follow [ADR-0035](2026-11-02-cursor-based-infinite-lists.md) and [ADR-0038](2026-11-08-authoritative-scope-context-for-cursor-lists.md); migrated legacy balances stay under [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md).

## Consequences

### Positive

- One balance definition for all consumers; `FINALIZED` receivables are no longer invisible.
- No dunning of invoices with a wrongly derived due date.
- Bank undo stays unaffected by dunning writes.

### Negative

- Tenants must maintain payment terms before they can issue (guard in place since AUT-1088).
- The cash desk does not yet settle `FINALIZED` invoices; that needs a separate code ticket.
- Fees and interest never reach the books until the tax-advisor items are closed.

### Neutral

- This ADR changes no code or schema; implementation is AUT-1074…AUT-1086.

## Alternatives Considered

| Option | Pros | Cons |
|--------|------|------|
| Keep `?? 0` fallback | No migration | Immediate overdue and dunning |
| Dunning columns on `Invoice` | Simple reads | Breaks bank undo revision check |
| Subtract pending payments | Smaller balance | Unconfirmed money hides real debt |
| Fee ladder per level as default | Common practice | Not allowed for AT B2C without T&Cs; B2B limited to one flat amount |
| Book fees and interest | Complete ledger | Tax and account questions open |

## References

- [Receivables and Dunning spec](../02-Feature-Specs/Finance/receivables-and-dunning.md)
- [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md), [ADR-0034](2026-11-02-custom-tenant-roles.md), [ADR-0035](2026-11-02-cursor-based-infinite-lists.md), [ADR-0038](2026-11-08-authoritative-scope-context-for-cursor-lists.md), [ADR-0040](2026-11-18-bank-reconciliation.md)

---

## Amendment (2026-12-24): open source check for dunning

**Status: proposed.** Question: can an existing project replace AUT-1074…AUT-1086? Repositories and documentation read on 2026-12-24, nothing installed.

| Project | Finding | Result |
|---|---|---|
| [Tryton account_dunning](https://github.com/tryton/tryton/tree/main/modules/account_dunning) (GPL-3) | Procedure with levels, block per item, removal on reconciliation | Best reference |
| [OCA account_credit_control](https://github.com/OCA/credit-control/tree/18.0/account_credit_control) (AGPL-3.0) | Policies with levels, run with lines, states "ignored" and "manual follow-up" | Reference |
| [ERPNext Dunning](https://github.com/frappe/erpnext/tree/develop/erpnext/accounts/doctype/dunning) (GPL-3.0) | Fee, interest, letter text per language | Reference |
| [Invoice Ninja](https://github.com/invoiceninja/invoiceninja) (Elastic 2.0) | Timed reminders with late fees | No |
| [Kill Bill](https://github.com/killbill/killbill) (Apache-2.0) | Overdue states for subscriptions, no letters | No |

**Result: keep the own design.** The candidates are parts of whole ERP or billing systems in Python, PHP or Java, not libraries. Ideas are used, no code is copied.

Already there: a block for a single invoice and for a whole customer, each **with a reason** (complaint, instalment agreement, other) and an **optional end date** (`src/dunning/dunning-block.*`), and letter texts in German and English per level (`DunningLevel`). This is the way to hold back an invoice for longer; a local test import from an older system showed that such holds are used regularly. Points to check in the open tickets:

1. A full payment closes the dunning case automatically. A reversed payment opens it again without a new letter.
2. A run can mark a proposal as "ignored" or "manual follow-up", with a reason. This applies to one run only. The screen offers the existing block next to it, so that the line does not come back in the next run without need. A block past its end date no longer holds the invoice.

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Issues | AUT-1073; builds AUT-1074…AUT-1086; related AUT-638, AUT-1078, AUT-1088 |
