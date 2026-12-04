---
title: "Receivables (Open Items) and Dunning"
date: "2026-12-04"
module: "Finance"
status: draft
linear-issue: "https://linear.app/auto-core-platform/issue/AUT-1073"
tags: [feature-spec, finance, receivables, dunning]
---

# Receivables (Open Items) and Dunning

## Summary

One contract for open items (OP) and dunning so AUT-1074 (OP-1) through AUT-1086 (DUN-5) share one balance definition, status rules, flags, permissions and legal requirements. Decisions: [ADR-0043](../../01-ADR/2026-12-04-receivables-and-dunning.md), building on [ADR-0023](../../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0031](../../01-ADR/2026-10-19-incadea-migration-hard-cutover.md), [ADR-0034](../../01-ADR/2026-11-02-custom-tenant-roles.md), [ADR-0035](../../01-ADR/2026-11-02-cursor-based-infinite-lists.md), [ADR-0038](../../01-ADR/2026-11-08-authoritative-scope-context-for-cursor-lists.md) and [ADR-0040](../../01-ADR/2026-11-18-bank-reconciliation.md). Invoice facts follow [[legal-invoicing-and-credit-notes]].

Legal gate met (Memo 16, 2026-11-26). Binding ACP Accounting decisions of 2026-11-26 apply. Pilot customer data only as synthetic fixtures.

Out of scope: code, cron/automatic runs, inkasso handover, DE rules, default interest, an as-of date for balances.

## Balance

One function (AUT-1074), used by bank reconciliation, cash desk, OP list and dunning:

| Field | Meaning |
|---|---|
| `gross` | Invoice gross amount |
| `credited` | Finalized credit notes |
| `paid` | Active settled payments |
| `pending` | PENDING/UNKNOWN payments (informational, not subtracted) |
| `outstanding` | `max(gross - credited - paid, 0)` |
| `signedBalance` | `gross - credited - paid`; negative = overpayment |

- Pending/UNKNOWN payments are not subtracted; the row shows "payment under review".
- Overpayment is shown as negative `signedBalance`; no offsetting against other invoices.
- Fees and interest are never part of the balance.

## Open statuses

| Status | Treatment |
|---|---|
| `ISSUED` | Open-capable |
| `FINALIZED` (vehicle sale, sales orders) | Open-capable (decision 6). Today excluded from bank (`bank-matching.query.ts`) and cash desk (`settlement-snapshot.validation.ts`); both use the shared function |
| `PAID` | Not open; shown as a hint only when balance != 0 |
| DRAFT/VOID, legacy open items | Not in scope (legacy: ADR-0031) |

## Due date (decision 8)

- Every invoice carries a payment term; due date is never empty.
- LegalEntity `payment_terms_days` is mandatory. Invoice commit guard: no `due_date = null`, and no `due_date` silently equal to the invoice date because terms are missing. The `?? 0` fallback in `invoice-snapshot-commit.service.ts` goes away. An explicit 0-day term stays possible but must be set deliberately.
- Bill-to customer `payment_terms_days` wins over the LegalEntity value (implemented via AUT-638).
- The guard and its tests need a code ticket; this ticket is docs only.
- The dunning proposal (AUT-1081) additionally refuses invoices without a valid due date.

## Aging buckets

Not due, 1–30, 31–60, 61–90, >90 days overdue. Days are counted on the **Europe/Vienna calendar day**.

## Last payment date

`coalesce(bank_transaction.booking_date, payment.external_receipt_date, createdAt as Vienna date)`. No schema change; no as-of date.

## Flags

| Area | Flag |
|---|---|
| OP list (read-only) | None; core |
| Dunning | `FinanceSettings.dunning_enabled`, default off |

## Data placement

Dunning state, level and block live in a separate table (e.g. `InvoiceDunningState`), not on `Invoice`. Bank undo compares the invoice revision including `updatedAt` (`bank-allocation.service.ts`), so dunning writes must not touch `Invoice`. Lists are cursor lists with SQL filters per ADR-0035/0038.

## Permissions (ADR-0034 catalogue pattern)

`finance.receivables.read`, `finance.dunning.read`, `finance.dunning.run`, `finance.dunning.approve`, `finance.dunning.settings.update`, `finance.dunning.block.update`.

## Fees and interest

Fees and interest appear only on the dunning letter. **Never booked, never in the accounting export, never in the OP balance** (decision 9).

### Defaults (MVP)

| Case | Default |
|---|---|
| Level 0 (payment reminder) | 0 EUR, always fee-free |
| AT B2C, any level | 0 EUR (optional postage amount only) |
| AT B2B | One-time 40 EUR flat amount per invoice; other levels fee-free |
| Fee ladder per level | None |
| Default interest | Not in MVP |

## Binding rules (Vorgaben 1–9)

| # | Rule | Statute |
|---|---|---|
| 1 | Level 0 is always a fee-free payment reminder (Zahlungserinnerung); fees from level 1 at the earliest | Memo 16 |
| 2 | AT B2C: default 0 EUR, optionally postage only. Any other consumer fee needs a visible notice that it requires an agreement in the tenant's T&Cs (AGB). No fee ladder per level | § 1333 Abs 2 ABGB; § 6 Abs 1 Z 15 KSchG |
| 3 | AT B2B: 40 EUR flat amount, charged **once per invoice**, not per level; no further fee ladder | § 458 UGB |
| 4 | Default interest: **later, not MVP** (recorded only): AT B2C 4 % p.a.; AT B2B 9.2 percentage points over the OeNB base rate valid on the first calendar day of the half-year, for that whole half-year; DE 5 / 9 percentage points over the base rate. No interest field or default in any MVP section | § 1000 Abs 1 ABGB; § 456 UGB; § 288 Abs 1/2 BGB |
| 5 | Letter must show invoice number and date, outstanding amount, due date, fees listed separately, payment details, new payment deadline, contact for objections. Forbidden in default texts: threats of criminal complaints, credit-agency entries (KSV/Schufa), garnishment (Pfändung), authority-like look, advertising. A collection-agency (Inkasso) note only as a factual statement | UWG § 1a |
| 6 | Tax: fees and interest are not taxable (damages): no VAT, no separate invoice document; the dunning letter is the document; shown only, never booked or exported | Decision 9 |
| 7 | Retention: dunning letters/notices AT 7 years, DE 8 years; delete-protected like invoices | § 132 BAO, § 212 UGB; § 147 AO, § 257 HGB |
| 8 | Payment term mandatory (see Due date) | Decision 8 |
| 9 | Email dunning (AUT-1086) allowed as contract performance if the email contains no advertising | TKG 2021 § 174 not triggered; Art. 6 Abs 1 lit b DSGVO |

## Open items for the tax advisor (before go-live, not blocking build)

- [ ] Interest day-count method
- [ ] RKSV treatment when a fee is paid in cash/card (§ 131b BAO)
- [ ] RZL/DATEV accounts for any later booking of fees/interest

## Acceptance cases

- [ ] RD-01: balance function returns all six fields; overpayment gives negative `signedBalance`, `outstanding` 0.
- [ ] RD-02: `FINALIZED` vehicle-sale and sales-order invoices appear as open; bank and cash desk accept them.
- [ ] RD-03: PENDING/UNKNOWN payment is not subtracted and shows "payment under review".
- [ ] RD-04: bucket boundaries evaluated on the Vienna calendar day (test across UTC midnight).
- [ ] RD-05: commit for a LegalEntity without payment terms fails; `due_date` is never null or silently equal to the invoice date.
- [ ] RD-06: dunning off by default; OP list works with no flag.
- [ ] RD-07: fees/interest never in balance or export.
- [ ] RD-08: level 0 has no fee; B2C default 0 EUR; B2B 40 EUR once per invoice.
