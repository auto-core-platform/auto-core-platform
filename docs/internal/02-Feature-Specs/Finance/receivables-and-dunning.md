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

## Code status (checked on `main` 09c9b44, 2026-12-04)

The AUT-1073 ticket text describes the code as of `origin/main d82d67125`. Some of it has changed since. This spec follows the current code; the corrections are:

| Ticket statement | Current code | Effect on this spec |
|---|---|---|
| Balance logic exists only in bank reconciliation | Shared function exists (AUT-1074, done): `apps/core-api/src/finance/receivables/invoice-balance.ts` with `computeInvoiceBalance` (TS) and `invoiceBalanceSql` (SQL). Used by bank (`bank-outstanding.ts`, `bank-matching.query.ts`), cash desk (`settlement-snapshot.validation.ts`) and invoice lists | Balance section describes the existing function; OP list and dunning reuse it |
| `invoice-snapshot-commit.service.ts` L195–198 uses `seller.payment_terms_days ?? 0` | Fallback removed (AUT-1088, done). L199–206: `resolveInvoicePaymentTermsDays(invoice.customer, seller)` then `computeInvoiceDates(invoice, paymentDays, timeZone)`. Missing or invalid terms throw 422 `INVOICE_PAYMENT_TERMS_MISSING` | Due-date rule is already enforced; no new code ticket needed for the guard |
| LegalEntity payment terms may be empty | `LegalEntity.payment_terms_days Int @default(14)`, not nullable (`schema.prisma` L541; migration `20261126150000_aut1088_mandatory_legal_entity_payment_terms`) | Mandatory by schema |
| `Customer.payment_terms_days` is ignored | Used: the invoice customer's value wins over the LegalEntity value (`invoice-snapshot-v2.ts` L29–48). The separate bill-to payer is not there yet (AUT-638 in progress) | Bill-to precedence stays a target (AUT-638) |
| `FINALIZED` excluded from bank (`bank-matching.query.ts` L80) | Bank includes it: `BANK_OPEN_INVOICE_STATUSES = [ISSUED, FINALIZED]` (L16–19, ADR-0040 amendment, AUT-1078). Invoices with a PENDING/UNKNOWN payment are not offered for matching (L88) | Only the cash desk still excludes `FINALIZED` |
| Cash desk excludes `FINALIZED` (`settlement-snapshot.validation.ts` L17–25) | Still true: L21–30 allow only `ISSUED` workshop invoices; sales-order and vehicle-sale invoices are outside the settlement slice | Open: cash desk for `FINALIZED` needs its own code ticket (see Open questions) |
| `sales/invoice-finalization.service.ts` L111–112 | Transition to `FINALIZED` now at L136 | Line reference only |
| `bank-allocation.service.ts` L94–96, 395 | `invoiceRevision` at L95–103 (includes `updatedAt`); compared at L400 | Line reference only |
| `schema.prisma` L621, L680, L627 | `Payment.external_receipt_date` L621, `BankTransaction.booking_date` L682, `Payment.createdAt` L629 | Line reference only |
| Due date on the Vienna calendar day | Computed on the site's time zone (`resolveSiteTimeZone`), default `Europe/Vienna` (`DEFAULT_INVOICE_TIME_ZONE`) | Same day for all current AT sites; aging stays on Vienna day |

Not yet in code (expected, later tickets): `FinanceSettings.dunning_enabled`, `InvoiceDunningState`, `finance.receivables.*` and `finance.dunning.*` permissions.

## Balance

One function (AUT-1074, implemented in `finance/receivables/invoice-balance.ts`), used by bank reconciliation, cash desk, OP list and dunning:

| Field | Meaning |
|---|---|
| `gross` | Invoice gross amount |
| `credited` | Finalized credit notes |
| `paid` | Active settled payments |
| `pending` | PENDING/UNKNOWN payments (informational, not subtracted) |
| `writtenOff` | Standing write-offs (Skonto, small amount, bad debt less what came in later) |
| `badDebt` | Part of `writtenOff` that is still a bad debt (AUT-4237) |
| `outstanding` | `max(gross - credited - paid - writtenOff, 0)` |
| `signedBalance` | `gross - credited - paid - writtenOff`; negative = overpayment |

- Pending/UNKNOWN payments are not subtracted; the row shows "payment under review".
- Overpayment is shown as negative `signedBalance`; no offsetting against other invoices.
- Fees and interest are never part of the balance.

## Open statuses

| Status | Treatment |
|---|---|
| `ISSUED` | Open-capable |
| `FINALIZED` (vehicle sale, sales orders) | Open-capable (decision 6). Bank already accepts it (AUT-1078). The cash desk (`settlement-snapshot.validation.ts`) still accepts only `ISSUED` workshop invoices. Both use the shared function |
| `PAID` | Not open; shown as a hint only when balance != 0 |
| DRAFT/VOID, legacy open items | Not in scope (legacy: ADR-0031) |

## Bad debts (AUT-4237)

- Write-off by hand on the invoice (`invoice.bad_debt.write`: OWNER, ADMIN, ACCOUNTING): reason (insolvency, settlement or judgement, own waiver), date uncollectable and evidence are mandatory; partial amounts; open dunning fees are a loss without VAT; under the margin scheme only the VAT of the margin is corrected.
- The VAT correction belongs to the month of uncollectability. A date in a month that is locked, or in closing for the caller (ADR-0003), is booked today and keeps that tax month; any locked or closing month warns to correct that VAT return.
- Money received later (manual transfer up to open amount plus bad debt) re-books the VAT in the payment month. A write-off is taken back by counter booking.
- Payment state `WRITTEN_OFF` when nothing is open and a bad debt stands; written-off amounts are in neither the open total nor aging.
- Credit insurance: AT the insurer's payment is consideration (record it as a payment first); DE it is damages (not recorded on the invoice).

## Due date (decision 8)

- Every invoice carries a payment term; due date is never empty.
- LegalEntity `payment_terms_days` is mandatory. Invoice commit guard: no `due_date = null`, and no `due_date` silently equal to the invoice date because terms are missing. An explicit 0-day term stays possible but must be set deliberately.
- Already implemented by AUT-1088: the `?? 0` fallback is gone, the column is non-null with default 14, and issue/finalize fails with 422 `INVOICE_PAYMENT_TERMS_MISSING` when no term resolves.
- Precedence: bill-to customer `payment_terms_days` → invoice customer → LegalEntity → error. Today the invoice customer wins over the LegalEntity; the bill-to step comes with AUT-638.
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

`GET /finance/dunning/due-summary` (AUT-2857, dashboard card) is the one dunning read open to `finance.dunning.read`: counts and sum of the notices due today on the caller's sites, without customer or invoice data. The proposal itself stays behind `finance.dunning.run`.

## Approval (AUT-1082)

`POST /finance/dunning/approve` (`finance.dunning.approve`, Owner/Admin, header `Idempotency-Key`) takes the proposed invoices with their level and creates one notice per customer in one transaction.

- Balance, blocks and levels are read again under row locks. Positions that changed are returned in `dropped` (`PAID`, `BLOCKED`, `PAYMENT_PENDING`, `ALREADY_NOTICED`, `LEVEL_CHANGED`, `NOT_ELIGIBLE`).
- An invoice already on a notice (not cancelled) at this level or higher gets no second one; the B2B flat fee is stored on one notice per invoice only (partial unique index).
- Numbers are `MA-{YYYY}-NNNN`, one series per tenant and Vienna year.
- The notice snapshot is immutable; DB triggers refuse deletes until `retain_until` (end of year + 7 AT, + 8 DE). Cancellation (AUT-1083) sets `cancelled_at` and keeps the record.
- `InvoiceDunningState.current_level` is not changed here (AUT-1083).

## Notice status and level progression (AUT-1083)

Status is `APPROVED` → `SENT` (channel: post, in person, external email, ACP email) → `CANCELLED` (reason required; also possible from `APPROVED`). `POST /finance/dunning/notices/{id}/send` and `/cancel` need `finance.dunning.approve`; `GET /finance/dunning/notices?customerId=|invoiceId=` (history, cancelled included) needs `finance.dunning.run`.

- `InvoiceDunningState.current_level` is raised when a notice is marked sent and falls back to the highest other sent notice on cancellation. `Invoice` is not written.
- While a notice is not sent, or through the last day of its `new_deadline` (Vienna), the invoice is not proposed. Levels are never skipped, however long the invoice is overdue: the first reminder above the last sent level comes next, once its `days_after_due` is reached. A never-noticed invoice therefore starts at level 1 at most (the level-0 payment reminder is optional), and after a cancellation the cancelled level is proposed again.
- A notice cannot be cancelled while a higher level of one of its invoices is not cancelled (409 `DUNNING_NOTICE_HAS_LATER`); the level-0 reminder is exempt.
- Sent notices appear in the customer timeline (`dunning_notice`), only while dunning is on.

## Fees and interest

Fees and interest appear only on the dunning letter. **Never booked, never in the accounting export, never in the OP balance** (decision 9).

### Defaults (MVP)

| Case | Default |
|---|---|
| Level 0 (payment reminder) | 0 EUR, always fee-free |
| AT B2C, any level | 0 EUR (optional postage amount only) |
| AT B2B | One-time 40 EUR flat amount per invoice; other levels fee-free |
| DE, any customer | As AT, but only once the customer is in default (AUT-4872, below) |
| Fee ladder per level | None |
| Default interest | Not in MVP |

### Germany: no fee before default (AUT-4872)

For a legal entity in Germany a fee needs default of payment (§ 286 BGB; the 40 EUR: § 288 (5) BGB, companies only). The level is proposed as in Austria, only the fee is left out. An invoice counts as in default when

- an earlier notice for it is marked sent, is not cancelled, and its `new_deadline` has passed, or
- the customer is a company and the due day is more than 30 days ago. Consumers do not get this rule, because the invoice does not tell them about it.

The flat fee is charged once per invoice, on the first letter that may carry it; `holds_b2b_flat_fee` of the earlier notices decides, not the level. Postage and consumer fee belong to the letter: one invoice in default is enough. The proposal returns `feeWithheldCount`, the invoices whose fee was left out for this reason. A letter that is already approved keeps its fee when the level-0 reminder it rests on is cancelled later; cancel that letter too.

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
- [ ] DE: when a fee may be charged (AUT-4872 rule above; assumption for the legal check in AUT-4493)
- [ ] RKSV treatment when a fee is paid in cash/card (§ 131b BAO)
- [ ] RZL/DATEV accounts for any later booking of fees/interest

## Open questions

- [ ] Cash desk for `FINALIZED` vehicle-sale and sales-order invoices (decision 6): which code ticket extends the settlement slice? None is linked yet.
- [ ] Bill-to customer without own payment terms (AUT-638): fall back to the invoice customer or directly to the LegalEntity?

## Acceptance cases

- [ ] RD-01: balance function returns all six fields; overpayment gives negative `signedBalance`, `outstanding` 0.
- [ ] RD-02: `FINALIZED` vehicle-sale and sales-order invoices appear as open in the OP list; bank accepts them (done, AUT-1078); cash desk per the open question below.
- [ ] RD-03: PENDING/UNKNOWN payment is not subtracted and shows "payment under review".
- [ ] RD-04: bucket boundaries evaluated on the Vienna calendar day (test across UTC midnight).
- [ ] RD-05: commit for a LegalEntity without payment terms fails; `due_date` is never null or silently equal to the invoice date.
- [ ] RD-06: dunning off by default; OP list works with no flag.
- [ ] RD-07: fees/interest never in balance or export.
- [ ] RD-08: level 0 has no fee; B2C default 0 EUR; B2B 40 EUR once per invoice.
