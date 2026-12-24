---
title: "German Cash Register: Connected External Register"
date: "2026-12-24"
module: Finance
status: proposed
linear-project: ""
linear-milestone: ""
tags: [feature-spec, finance, cash-register, germany]
---

# German Cash Register: Connected External Register

## Summary

German sites take cash and card payments on an external register with a certified security device. ACP hands over invoice and amount, takes back the receipt data and compares the daily totals. Decision, law and open expert questions: [ADR-0057](../../01-ADR/2026-12-24-german-cash-register.md). Status: proposed; only the manual receipt number exists today.

## User Stories

- As a service advisor, I send an invoice to the register and see it as paid when the customer has paid.
- As a cashier, I type no amount twice.
- As accounting, I see per site and day whether the register and ACP show the same totals.
- As an owner, I can be sure that nobody records cash in ACP without a register receipt.

## Slices

| Slice | Content | Needs |
|---|---|---|
| 1 | Server rule for German legal entities | Direction accepted |
| 2 | Daily comparison with typed or uploaded totals | Slice 1 |
| 3 | Register connection (port and first adapter) | Product of the first German customer |

## Slice 1: Server Rule

For a legal entity with `country_iso = DE`:

| Action | Result |
|---|---|
| Payment `CASH` or `CARD` with external receipt number and date | Allowed, status `SETTLED_EXTERNAL` |
| Payment `CASH` or `CARD` without them | `422 EXTERNAL_RECEIPT_REQUIRED` |
| Setting the mode `REQUIRED_ACP_RKSV` | `422 FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY` |
| `BANK_TRANSFER`, bank reconciliation, customer credit | Unchanged |

The rule sits in the settlement service and also covers the public API, MCP tools and imports. The error code names are proposals; existing codes are reused where they fit.

## Slice 2: Daily Comparison

- One record per site, register and business day: totals per payment type from the register, entered by hand or uploaded, with the number of the daily closing.
- ACP shows its own total of `SETTLED_EXTERNAL` payments with the same receipt date, the difference, and the list of payments.
- A difference needs a note before the day is marked as checked. ACP never changes payments to make the totals match.
- The register is the original record. This view is a control, not a cash book, and is labelled as such.

## Slice 3: Register Connection

Port operations: `requestPayment(invoice number, amount, currency, reference)`, `getResult(reference)`, `cancelRequest(reference)`, `getDailyClosing(register, day)`.

- The reference is created by ACP and is unique. A repeated request with the same reference never causes a second payment.
- If the answer is missing, the payment stays "open at the register". ACP asks again and does not guess. The invoice is not marked as paid.
- The amount in the answer decides. A partial payment leaves the rest open. An amount above the open balance is refused and shown for clarification.
- A refund on the register is stored as its own row that refers to the first payment.
- Credentials are stored like other integration secrets and never logged. Card numbers are never requested or stored.

## Accounting

In phase 1 the takings reach accounting through the register. The ACP export contains the invoices, not these payments. The tax adviser confirms the way before go-live, so that nothing is booked twice or missing.

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | German site, cash without receipt number | Refused by the server |
| 2 | Austrian site | Behaviour unchanged |
| 3 | Same request sent twice | One payment |
| 4 | Register does not answer | Invoice stays open, state visible |
| 5 | Customer pays 60.00 of 100.00 | 40.00 stay open |
| 6 | Closing total 10.00 higher than ACP | Difference shown, note required |
| 7 | User without access to the site | Not found |

## Out of Scope

Own signing for Germany, cash book, till count, deposits and withdrawals, DSFinV-K export, reporting to the tax office, card terminals. See ADR-0057 section 4 for the trigger.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4362 |
