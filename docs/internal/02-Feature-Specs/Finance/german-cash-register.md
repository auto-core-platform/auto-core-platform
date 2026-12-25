---
title: "German Cash Register: Connected External Register"
date: "2026-12-24"
module: Finance
status: accepted
linear-project: ""
linear-milestone: ""
tags: [feature-spec, finance, cash-register, germany]
---

# German Cash Register: Connected External Register

## Summary

German sites take cash and card payments on an external register with a certified security device. ACP hands over invoice and amount, takes back the receipt data and compares the daily totals. Decision, law and open expert questions: [ADR-0057](../../01-ADR/2026-12-24-german-cash-register.md). Status: accepted on 2026-12-25 before the review by a tax adviser; only the manual receipt number exists today.

## User Stories

- As a parts seller or service advisor, I send an invoice to the register and see it as paid when the customer has paid.
- As a cashier, I type no amount twice, also when a customer pays several invoices at once.
- As a salesperson, I have a deposit taken for a customer before any invoice exists.
- As accounting, I see per site and day whether the register and ACP show the same totals.
- As an owner, I can be sure that nobody records cash in ACP without a register receipt.

## Slices

| Slice | Content | Needs |
|---|---|---|
| 0 | Tax adviser review: may ACP store a reference to a finished register receipt on an invoice? Working assumption: yes (ADR-0057) | Runs in parallel, blocks nothing |
| 1 | Rules for German legal entities | – |
| 2 | Daily comparison with typed totals | Slice 1 |
| 3 | Register connection (port and first adapter) | Slice 1, product of the first German customer |

Slices 1 and 2 are enough for the first version: staff take the payment on the register and assign its receipt in ACP. If the answer in slice 0 is no, the assignment is switched off and ACP takes over daily totals only (ADR-0057 section 2).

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
| Reservation deposit | Today the field on the stock car is a note. The screen says that the deposit is taken on the register. When deposits become real payments (AUT-4444), a German site needs a bank transfer or a register receipt for them, like every other payment. In the test import, deposits at the register were frequent and nearly always named only the customer. A deposit therefore needs a customer; order and stock car are optional. |
| One receipt for several invoices | A normal case, not a warning. The user picks the open invoices of the customer in one step and assigns an amount to each. The sum must equal the receipt amount. If the receipt also pays something ACP does not know, for example an invoice of the old system, that part is entered in the same step as "not in ACP" with a reason and appears in the daily comparison of the receipt date. ACP stores one payment per invoice with the same receipt number, in one transaction. Workshop, parts and vehicle invoices can be mixed. |
| Same receipt number in a second step | Warning when number, site and day are already used. Allowed after confirmation. |
| Wording | "Beleg der Kasse zuordnen" instead of "Zahlung erfassen"; no payment receipt from ACP. |

The rules sit in the service and also cover the public API and MCP tools. The margin rule also helps Austrian sites with an external register; the wording and payout rules are for Germany only.

## Slice 2: Daily Comparison

- One record per site and business day: number of the daily closing and totals per payment type, typed from the register's closing receipt. A split by register follows with slice 3, because `Payment` has no register number today.
- ACP's side comes from the existing payment journal (`finance/payment-journal`), limited to external settlements and payouts with a register receipt, by receipt date (`value` basis). A **reversed** external settlement counts on no day: neither its booking row nor its reversal row is included, because a reversal corrects an assignment and moves no money. There is no second calculation.
- **Only money from customers is compared.** Cash taken to the bank and small expenses paid from the till (for example registration fees) are not takings. If the closing receipt has separate totals for them, they are not typed. If its total includes them, they are entered as "not in ACP" with their sign.
- The register also contains money from customers that ACP does not know. The user enters it as "not in ACP" with a reason. Only the rest is a difference.
- **No double count.** If a receipt that was entered as "not in ACP" is assigned to an invoice later, the entry of that day is reduced by the same amount in the same step. A checked day that changes is opened again and marked.
- **Fixed reasons:** bank deposit, small expense, change money, payment on an invoice of the old system, deposit (only as long as deposits are a note in ACP), sale without an ACP invoice, other (text required). Once deposits are payments in ACP, the reason "deposit" is removed, otherwise they would count twice.
- A remaining difference needs a note before the day is marked as checked. ACP never changes payments to make the totals match.
- The register is the original record. This view is a control, not a cash book, and is labelled as such.

## Slice 3: Register Connection

Port operations: `requestPayment(reference, purpose, amount, currency, customer number, documents)`, `getResult(reference)`, `cancelRequest(reference)`. `purpose` is `INVOICE` or `DEPOSIT`. `documents` is a list: one or more invoice numbers with amounts, or for a deposit an optional order number. Reading daily closings is added when the first product offers it.

- The reference is created by ACP and is unique. A repeated request with the same reference never causes a second payment.
- If the answer is missing, the payment stays "open at the register". ACP asks again and does not guess. The invoice is not marked as paid.
- **The register's result is always stored**, because the money has already been taken. New table `external_register_results`: reference (unique per tenant), site, purpose, customer, optional order, requested amount, state (`OPEN`, `DONE`, `CANCELLED`), receipt number and date, register number, payment type, received amount. New table `external_register_allocations`: result, invoice, requested amount, assigned amount.
- One payment per invoice is created from these rows for the assigned amount, at most the open balance of that invoice. If less was received than requested, the invoices are filled in the order of the list. For the purpose `INVOICE`, received minus the sum of all assigned amounts is "to clarify". It is listed and counts on ACP's side in the daily comparison. A person decides: **customer credit** – the assigned amount rises by it, so it is counted once; with several invoices the person picks the invoice, the default is the last one in the list; **paid back on the register** – number, date and payment type of the refund receipt are stored, and the amount counts as negative on that day.
- Reversing the payment lowers the assigned amount. The money returns to "to clarify" and still counts on its receipt day.
- **Deposit:** the received amount is a deposit of the customer, not "to clarify". It counts on its receipt day and is later offset against an invoice; the offset is not register money and is not counted again. How it is stored is decided with AUT-4444 and AUT-2925; the purpose `DEPOSIT` is not switched on before.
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
| 6 | Same receipt number typed again in a second step | Warning, then allowed |
| 7 | Same request sent twice | One payment |
| 8 | Register does not answer | Invoice stays open, state visible |
| 9 | Customer pays 60.00 of 100.00 | 40.00 stay open |
| 10 | 100.00 open, a transfer of 60.00 is matched, then the register reports 100.00 | 40.00 assigned, 60.00 "to clarify"; daily comparison: ACP 100.00, difference 0.00 |
| 11 | 100.00 paid on day 1, 30.00 refunded on day 5 | Day 1 = 100.00, day 5 = −30.00 |
| 12 | Receipt of 100.00 from day 1 assigned to the wrong invoice, reversed on day 2 and assigned to the right one | Day 1 = 100.00, day 2 = 0.00 |
| 13 | Closing 510.00, ACP 400.00, "not in ACP" 100.00 | Difference 10.00, note required |
| 14 | User without access to the site | Not found |
| 15 | One receipt of 150.00 for a workshop invoice of 100.00 and a parts invoice of 50.00 | Two payments with the same number, both invoices paid, no warning; day total 150.00 |
| 16 | As 15, but the assigned amounts add up to 140.00 | Refused, sum shown |
| 17 | Register receives 120.00 for the request of case 15 | 100.00 on the first, 20.00 on the second invoice; 30.00 stay open |
| 18 | Deposit of 500.00 from a customer without invoice or order (after AUT-4444) | Stored for the customer, day total 500.00, nothing "to clarify" |
| 19 | Takings 800.00; 600.00 taken to the bank, shown separately on the closing receipt | 800.00 typed, difference 0.00 |
| 20 | As 19, but the closing receipt shows only 200.00 | "Not in ACP" −600.00 with reason "bank deposit", difference 0.00 |
| 21 | Deposit 500.00 entered as "not in ACP" on day 1; on day 20 the same receipt is assigned to the final invoice | Day 1 still counts 500.00 once, difference 0.00, day marked as changed |

## Out of Scope

Own signing for Germany, cash book, till count, deposits and withdrawals, DSFinV-K export, reporting to the tax office, card terminals. See ADR-0057 section 4 for the trigger.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4362; slice 1: AUT-4483, AUT-4488, AUT-4489, AUT-4490; slice 2: AUT-4491; slice 3: AUT-4492; tax adviser review: AUT-4493 |
