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
| 0 | Written answer of the tax adviser: may ACP store a reference to a finished register receipt on an invoice? | – |
| 1 | Rules for German legal entities | Slice 0, direction accepted |
| 2 | Daily comparison with typed totals | Slice 1 |
| 3 | Register connection (port and first adapter) | Slice 1, product of the first German customer |

If the answer in slice 0 is no, slices 1 to 3 are not built. ACP then takes over daily totals only (ADR-0057 section 2).

## Slice 1: Rules for German Legal Entities

Already in the code (`main` 4377fd60):

- `OFF` and `UNKNOWN` refuse every settlement (`FISCAL_PATH_DISABLED`).
- The external mode refuses a settlement without receipt number and date (`SETTLEMENT_NOT_IN_SLICE`).
- A settlement with ACP signing is refused outside Austria.

To add:

| Point | Rule |
|---|---|
| Setting the mode | A German legal entity cannot be set to `REQUIRED_ACP_RKSV`: `422 FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY`. Today only the settlement fails. |
| Error code | A missing receipt gets its own code `EXTERNAL_RECEIPT_REQUIRED`. |
| Margin-scheme invoices | The external mode also accepts `MARGIN_SCHEME` invoices. Today every settlement needs `STANDARD`, so a used car cannot be paid by cash or card at all. ACP signing for Austria stays `STANDARD` only. |
| Payout of customer credit | Today a payout has a date and a free reference, but does not say how it was paid. It must state "bank transfer" or "register" with number and date of the receipt. |
| Reservation deposit | The field on the stock car stays a note. The screen says that the deposit is taken on the register. |
| Same receipt number twice | Warning when number, site and day are already used. Allowed after confirmation, because one receipt can cover two invoices. |
| Wording | "Beleg der Kasse zuordnen" instead of "Zahlung erfassen"; no payment receipt from ACP. |

The rules sit in the service and also cover the public API and MCP tools. The margin rule also helps Austrian sites with an external register; the wording and payout rules are for Germany only.

## Slice 2: Daily Comparison

- One record per site and business day: number of the daily closing and totals per payment type, typed from the register's closing receipt. A split by register follows with slice 3, because `Payment` has no register number today.
- ACP's side comes from the existing payment journal (`finance/payment-journal`), limited to external settlements. There is no second calculation.
- The register also contains money ACP does not know: deposits, payments on invoices of the old system, small sales. The user enters such amounts as "not in ACP" with a reason. Only the rest is a difference.
- A remaining difference needs a note before the day is marked as checked. ACP never changes payments to make the totals match.
- The register is the original record. This view is a control, not a cash book, and is labelled as such.

## Slice 3: Register Connection

Port operations: `requestPayment(invoice number, amount, currency, reference)`, `getResult(reference)`, `cancelRequest(reference)`. Reading daily closings is added when the first product offers it.

- The reference is created by ACP and is unique. A repeated request with the same reference never causes a second payment.
- If the answer is missing, the payment stays "open at the register". ACP asks again and does not guess. The invoice is not marked as paid.
- **The register's result is always stored**, because the money has already been taken. Up to the open balance it is assigned to the invoice. The rest is shown as "to clarify" and becomes a customer credit only when a person decides it.
- A partial payment leaves the rest open.
- A refund happens on the register first. In ACP the assigned receipt is reversed with the existing reversal, and number and date of the refund receipt are required. A partial refund is a reversal plus a new assignment of the smaller amount with the same receipt.
- `Payment` gets an optional register number and refund receipt number and date.
- Credentials are stored like other integration secrets and never logged. Card numbers are never requested or stored.

## Accounting

In phase 1 the takings reach accounting through the register. The ACP export contains the invoices, not these payments. The tax adviser confirms the way before go-live, so that nothing is booked twice or missing.

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | German site, cash without receipt number | Refused by the server |
| 2 | Austrian site with ACP signing | Behaviour unchanged |
| 3 | German legal entity set to ACP signing | Refused when saving |
| 4 | Margin-scheme invoice 12,000.00, card receipt 5,000.00 | Accepted, 7,000.00 stay open |
| 5 | Payout of 50.00 credit without the way of payment | Refused |
| 6 | Same receipt number on a second invoice | Warning, then allowed |
| 7 | Same request sent twice | One payment |
| 8 | Register does not answer | Invoice stays open, state visible |
| 9 | Customer pays 60.00 of 100.00 | 40.00 stay open |
| 10 | 100.00 open, a transfer of 60.00 is matched, then the register reports 100.00 | 40.00 assigned, 60.00 "to clarify" |
| 11 | Closing 510.00, ACP 400.00, "not in ACP" 100.00 | Difference 10.00, note required |
| 12 | User without access to the site | Not found |

## Out of Scope

Own signing for Germany, cash book, till count, deposits and withdrawals, DSFinV-K export, reporting to the tax office, card terminals. See ADR-0057 section 4 for the trigger.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4362 |
