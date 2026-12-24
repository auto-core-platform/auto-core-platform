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

If the answer in slice 0 is no, ACP takes over daily totals only (ADR-0057 section 2). Two rules of slice 1 are built in any case: no ACP signing for Germany, and a payout states how it was paid.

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
| Margin-scheme invoices | The external mode also accepts `MARGIN_SCHEME` invoices. Today every settlement needs `STANDARD`, so a used car cannot be paid by cash or card at all. ACP signing for Austria stays `STANDARD` only. The totals check must use `snapshot.total_gross` for margin invoices, because they have no VAT breakdown; today it would compare 0.00 with the total. |
| Payout of customer credit | Today a payout has a date and a free reference, but does not say how it was paid. It must state "bank transfer" or "register", the latter with payment type, number and date of the receipt. |
| Refund, full or partial | A credit note creates the customer credit, then the payout above books the money on the day of the refund. The existing reversal stays for an assignment made by mistake and for a receipt that was cancelled on the register on the same day. It is not used for a later refund, because it would change the total of the original day. |
| Reservation deposit | Today the field on the stock car is a note. The screen says that the deposit is taken on the register. When deposits become real payments (AUT-4444), a German site needs a bank transfer or a register receipt for them, like every other payment. |
| Same receipt number twice | Warning when number, site and day are already used. Allowed after confirmation, because one receipt can cover two invoices. |
| Wording | "Beleg der Kasse zuordnen" instead of "Zahlung erfassen"; no payment receipt from ACP. |

The rules sit in the service and also cover the public API and MCP tools. The margin rule also helps Austrian sites with an external register; the wording and payout rules are for Germany only.

## Slice 2: Daily Comparison

- One record per site and business day: number of the daily closing and totals per payment type, typed from the register's closing receipt. A split by register follows with slice 3, because `Payment` has no register number today.
- ACP's side comes from the existing payment journal (`finance/payment-journal`), limited to external settlements and payouts with a register receipt, by receipt date (`value` basis). A **reversed** external settlement counts on no day: neither its booking row nor its reversal row is included, because a reversal corrects an assignment and moves no money. There is no second calculation.
- The register also contains money ACP does not know: deposits, payments on invoices of the old system, small sales. The user enters such amounts as "not in ACP" with a reason. Only the rest is a difference.
- A remaining difference needs a note before the day is marked as checked. ACP never changes payments to make the totals match.
- The register is the original record. This view is a control, not a cash book, and is labelled as such.

## Slice 3: Register Connection

Port operations: `requestPayment(invoice number, amount, currency, reference)`, `getResult(reference)`, `cancelRequest(reference)`. Reading daily closings is added when the first product offers it.

- The reference is created by ACP and is unique. A repeated request with the same reference never causes a second payment.
- If the answer is missing, the payment stays "open at the register". ACP asks again and does not guess. The invoice is not marked as paid.
- **The register's result is always stored**, because the money has already been taken. New table `external_register_results`: reference (unique per tenant), site, invoice, requested amount, state (`OPEN`, `DONE`, `CANCELLED`), receipt number and date, register number, payment type, received amount, assigned amount.
- The payment is created from this row for the assigned amount, at most the open balance. Received minus assigned is "to clarify". It is listed and counts on ACP's side in the daily comparison. A person decides: **customer credit** – the assigned amount rises by it, so it is counted once; **paid back on the register** – number, date and payment type of the refund receipt are stored, and the amount counts as negative on that day.
- Reversing the payment lowers the assigned amount. The money returns to "to clarify" and still counts on its receipt day.
- A partial payment leaves the rest open.
- A refund happens on the register first and is booked in ACP as in slice 1.
- Credentials are stored like other integration secrets and never logged. Card numbers are never requested or stored.

## Accounting

In phase 1 the takings reach accounting through the register. The ACP export contains the invoices, not these payments. The tax adviser confirms the way before go-live, so that nothing is booked twice or missing.

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | German site, cash without receipt number | Refused by the server |
| 2 | Austrian site with ACP signing | Behaviour unchanged |
| 3 | German legal entity set to ACP signing | Refused when saving |
| 4 | Finalized margin sale 12,000.00, card receipt 5,000.00; also with a trade-in | Accepted, 7,000.00 stay open; with a trade-in the amount billed counts |
| 5 | Payout of 50.00 credit without the way of payment | Refused |
| 6 | Same receipt number on a second invoice | Warning, then allowed |
| 7 | Same request sent twice | One payment |
| 8 | Register does not answer | Invoice stays open, state visible |
| 9 | Customer pays 60.00 of 100.00 | 40.00 stay open |
| 10 | 100.00 open, a transfer of 60.00 is matched, then the register reports 100.00 | 40.00 assigned, 60.00 "to clarify"; daily comparison: ACP 100.00, difference 0.00 |
| 11 | 100.00 paid on day 1, 30.00 refunded on day 5 | Day 1 = 100.00, day 5 = −30.00 |
| 12 | Receipt of 100.00 from day 1 assigned to the wrong invoice, reversed on day 2 and assigned to the right one | Day 1 = 100.00, day 2 = 0.00 |
| 13 | Closing 510.00, ACP 400.00, "not in ACP" 100.00 | Difference 10.00, note required |
| 14 | User without access to the site | Not found |

## Out of Scope

Own signing for Germany, cash book, till count, deposits and withdrawals, DSFinV-K export, reporting to the tax office, card terminals. See ADR-0057 section 4 for the trigger.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4362 |
