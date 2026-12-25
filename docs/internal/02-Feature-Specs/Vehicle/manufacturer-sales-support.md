---
title: "Manufacturer Sales Support (Verkaufshilfe)"
date: "2026-12-25"
module: Vehicle
status: accepted
status-note: "accepted for the Product Owner by Claude, 2026-12-25; tax points open (AUT-4493); not implemented"
linear-project: ""
linear-milestone: ""
tags: [feature-spec, vehicle, sales, finance]
---

# Manufacturer Sales Support (Verkaufshilfe)

## Summary

Manufacturers pay dealers money for certain sales, for example 1,500 per car of one model in one quarter. The dealer must claim it in time and prove the registration. A salesperson counts on this money when giving a discount. If the claim is forgotten or paid too low, the profit is gone. ACP stores the programmes, the expected money per car, the claim and what was really paid.

Related: [sale lines](vehicle-sale-lines.md), [vehicle order](vehicle-order.md), [stock trading](vehicle-stock-trading.md).

## User Stories

- As a sales manager, I enter the programmes of a make with period, amount and deadline.
- As a salesperson, I pick a programme in the sale.
- As an owner, I see the profit with and without support.
- As back office, I see which claims must be sent this week.
- As accounting, I match the manufacturer's credit note to the cars and see what is missing.

## Decisions

Decided by Claude for the Product Owner, 2026-12-25.

1. Programmes per make: name, code, period, amount or percent, condition "registration needed", claim deadline.
2. A programme is picked in the sale or the vehicle order. The profit is shown with and without support.
3. Status: expected, claimed, received, refused. Partial amounts are possible; differences stay visible.
4. Accounting matches the credit note or payment of the manufacturer. Support never changes the margin VAT.
5. Lists "open longer than X days" and "deadline near".

**Details added here:** all amounts are **net**. Support is never booked in the vehicle ledger and never changes the cost, the price or the invoice of the customer.

## Data Model

| New table | Content |
|---|---|
| `sales_support_programs` | Make, name, code, payer (vendor), first and last day, date that counts, amount or percent, registration needed, deadline rule, combinable, note, active |
| `sales_support_claims` | Programme, frozen copy of its terms, vehicle sale **or** vehicle order, net list price for a percent programme, expected amount, claimed amount, claim date, manufacturer's reference, deadline, status, reason of refusal, accepted difference with reason and user |
| `sales_support_receipts` | Claim, net amount (positive or negative), date, source, link to the vendor credit note or a typed payment reference, user |

| Field | Values |
|---|---|
| Date that counts | Contract, registration or handover |
| Deadline rule | A fixed day, or a number of days after registration or handover |
| Source of a receipt | `VENDOR_CREDIT_NOTE`, `PAYMENT` |

- A percent is always a percent of the net list price of the car. The vehicle order has a field for it, but it is optional. If it is empty when a percent programme is picked, ACP asks for it and saves it on the order. A stock car has no such field, so the user enters it with the claim.
- The code is unique per make and period. Two versions of one code must not overlap.
- A programme that is used is never deleted, only switched off. A change does not touch existing claims, because they hold a frozen copy.
- Receipts are never changed. A mistake is corrected by a counter entry with a reason.
- The database allows one claim per programme and sale, and one per programme and vehicle order. `CANCELLED` claims do not count.
- `docs/deletion-policy.md` gets the three tables. A vendor that is the payer of a programme cannot be deleted; the delete check and the vendor row are extended in slice C1.

## Status

| Status | Meaning |
|---|---|
| `EXPECTED` | Picked, not yet claimed |
| `CLAIMED` | Sent to the manufacturer on a day, with amount and optional reference |
| `RECEIVED` | Paid in full, or paid in part and the difference was accepted |
| `REFUSED` | Refused by the manufacturer, reason required |
| `CANCELLED` | Sale or order ended before the claim was sent. Final; not in lists or profit |

- A part payment leaves the claim `CLAIMED` and shows "1,200.00 of 1,400.00". It becomes `RECEIVED` when the sum reaches the claimed amount, or when somebody accepts the difference with a reason. The difference stays visible after that.
- More money than claimed is allowed and shown as a positive difference.
- `REFUSED` can go back to `CLAIMED` after an objection, with a note.
- Money that arrives before the claim was marked as sent: ACP asks for the claim date first.

## Flow in the Sale

1. ACP shows programmes that fit the make and the date. The user picks one or more. ACP never picks by itself.
2. The expected amount is calculated and can be changed with a reason.
3. If the date that counts is not known yet, ACP uses today and says "to be checked". When the real date is entered and is outside the period, the claim is marked. It is not removed.
4. Two programmes that are not combinable give a warning, not a refusal, because the terms of the manufacturer decide.
5. "Als eingereicht markieren" stores date, amount and reference. If a registration is needed and the car has no first registration date, ACP warns. ACP does not send anything to the manufacturer.

A claim on a vehicle order moves to the sale when the sale is created. It is not copied.

**Stock order.** Its claims stay on the order after the receipt. When a normal sale is later created for the car, all claims of the order that are not `CANCELLED` move to this sale in the same transaction. ACP finds the order through its link to the purchase of the car in the current stock cycle. If the draft of this sale is cancelled, its claims go back to the stock order with their status; they are not cancelled. So they are already on the order when the receipt is undone afterwards. A claim on an earlier sale that was invoiced stays there.

If the receipt of the car is undone, the order goes on. All claims move back to it with their status **before** the sale draft is cancelled, so an `EXPECTED` claim stays `EXPECTED`. The rule for a cancelled sale draft does not apply here.

**Profit.** Both values are shown side by side:

- Without support: as today.
- With support: plus the received amount, and for open claims the rest that is still expected. A refused claim counts only with money that was really received.

The sale page, the margin report and its CSV show both. Totals say how much of the support is only expected. Money that arrives in a later month belongs to the sale. The existing profit column does not change.

## Accounting

- **Credit note of the manufacturer:** entered as a vendor credit note, which ACP already has with document, tax rate and accounting export. Accounting distributes its **net** amount over one or more claims, also of several cars. The credit note must be from the payer of the programme and belong to the same legal entity as the site of the claim. The sum cannot be higher than the net amount of the credit note. ACP locks the row of the credit note while it checks and saves, so two users cannot use the same money twice. A rest without a claim stays visible.
- **Payment without a credit note:** accounting enters date, amount and bank reference on the claim. ACP does not post it; accounting books it in its own system. Matching from the bank page is not part of version 1.
- **The claim itself is never exported.** The vendor credit note is exported once, as today. So nothing is posted twice.
- Support is not an open item of a customer and never appears in dunning.
- **Margin VAT:** the calculation reads only sales price and purchase price. No support amount reaches it. A test proves this.

**Fit with AUT-4487.** That issue books a bonus as a negative cost on a stock car. The rule is: one amount, one place.

| Money | Place |
|---|---|
| Support for a sale to a customer, with a programme | Claim in this spec |
| Bonus without a programme or for an unsold car, for example volume or demo car bonus | `BONUS` row of AUT-4487 |

If a car has a claim and somebody enters a `BONUS` row, or the other way round, ACP warns and shows both amounts. The "profit without support" already contains a `BONUS` row, because it lowers the cost.

## Screens

- "Verkaufshilfen" in the vehicle stock area with two tabs: claims and programmes.
- Claim list: car, customer, programme, status, expected, claimed, received, difference, deadline, days open.
- Filter **"Offen länger als X Tage"**: status `CLAIMED`, counted from the claim date; X can be changed, default 30.
- Filter **"Frist nahe"**: status `EXPECTED` with a deadline in the next 14 days, or missed. Missed ones are first and marked. The number of days can be changed.
- A claim whose deadline cannot be calculated yet, because registration or handover is missing, shows "deadline unknown".
- The sale page has a small block "Verkaufshilfe" below the lines. Customer documents never show it.

## Roles

| Action | Roles |
|---|---|
| Manage programmes | Owner, admin |
| Pick a programme, mark as claimed, refused | Owner, admin, sales |
| Enter and correct receipts, accept a difference | Owner, admin, accounting |
| Read claims | Owner, admin, sales, accounting |
| See profit with and without support | `vehicle_stock.cost.read` only |

- Programmes belong to the company (tenant). Claims belong to the site of the sale. Technicians and the demo user have no access.
- Accounting sees amounts of the claims, not the profit of the car.
- Agents may read the lists, if the user may. They cannot enter receipts or accept differences.

## Edge Cases

- **Sale draft cancelled** (slice A0 of the [vehicle order](vehicle-order.md)), **customer withdraws, or order cancelled:** an `EXPECTED` claim becomes `CANCELLED`, except a claim that came from a [stock order](#flow-in-the-sale). A `CLAIMED` claim stays and is marked "sale ended, check".
- **Sale taken back after the claim was sent or paid:** the claim stays and is marked "sale taken back, check repayment". A repayment is a negative receipt.
- **Customer changes on the sale:** the claim stays and is marked for checking.
- **Percent and the list price changes:** an `EXPECTED` amount is calculated again and the change is shown. A claimed amount never changes. An amount changed by hand stays. The sales price has no influence.
- **Wrong vendor credit note:** a vendor credit note cannot be edited or cancelled in ACP today. A wrong match is corrected with a counter entry on the claim. If ACP gets a cancellation later, it must be refused while receipts refer to the note.
- **Payer is not the supplier of the car:** allowed; the payer is a vendor of its own.
- **Fiscal lock date:** a receipt from a vendor credit note uses the date of that document. A claim posts nothing, so it is not blocked.

## Slices

| Slice | Content | Needs |
|---|---|---|
| C1 | Programmes: table, page, rules, vendor delete check | – |
| C2 | Claims in the sale, status up to claimed, refused and cancelled, profit with and without support | C1, A0 of the [vehicle order](vehicle-order.md) |
| C3 | Receipts, match with vendor credit notes, differences | C2 |
| C4 | List filters, margin report and CSV with both values, hint for `BONUS` rows | C3; the hint needs AUT-4487 |
| C5 | Claims on a vehicle order, also a stock order with a later sale | C2, A5 of the vehicle order |

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | AT new car sold for 30,000.00 (25,000.00 net), cost 24,000.00, programme 1,500.00 | Profit 1,000.00 without, 2,500.00 with support; invoice unchanged |
| 2 | Programme 5 %, net list price 28,000.00, sold for 25,000.00 net | Expected 1,400.00 |
| 3 | Claimed 1,400.00, credit note 1,200.00 net (1,440.00 gross) | Still claimed, "1,200.00 of 1,400.00", difference −200.00 |
| 4 | Case 3, difference accepted | Received; difference still shown; profit with support plus 1,200.00 |
| 5 | Credit note 3,000.00 net for claims of 1,000.00, 1,500.00 and 500.00 | Three receipts, rest 0.00; in the accounting export once |
| 6 | Case 5, a further 100.00 is matched | Refused |
| 7 | AT margin car, purchase 10,000.00, sale 12,000.00, support 500.00 | Margin VAT 333.33 as before; profit 1,666.67 without, 2,166.67 with support |
| 8 | Programme ends 31 March, counts by registration, registered 2 April | Claim marked "outside the period", not deleted |
| 9 | Deadline 30 days after registration on 1 March, today 20 March | Deadline 31 March, in "deadline near" |
| 10 | Case 9, no registration date | "Deadline unknown" |
| 11 | Claimed 40 days ago, X = 30 | In "open longer than" |
| 12 | Claimed 1,500.00 and refused | Profit with support = profit without; reason visible |
| 13 | Programme changed from 1,500.00 to 1,000.00 | Existing claim stays 1,500.00 |
| 14 | Sale taken back after 1,500.00 was received | Marked for checking; receipt −1,500.00 brings the sum to 0.00 |
| 15 | Same receipt sent twice | One receipt |
| 16 | Salesperson enters a receipt | Refused |
| 17 | `BONUS` row on a car with a claim | Warning with both amounts |
| 18 | Offer, contract and invoice PDF | No support amount |
| 19 | Customer withdraws from an order with one expected and one claimed programme | Expected one `CANCELLED`, claimed one stays and is marked |
| 20 | Case 19, the same programme picked for the next customer of the order | Allowed for the cancelled one, refused for the claimed one |
| 21 | Two users match the last 1,000.00 of one credit note at the same time | One is saved, the other is refused |
| 22 | Credit note of another legal entity | Refused |
| 23 | Receipt of the car undone, one claim expected and one sent | Both are on the order again with the same status |
| 24 | Stock order with one claim is received, the car is sold two months later with a normal sale | The claim is on the sale with the same status, and no longer on the order |
| 25 | Case 24, but the sale draft is cancelled | The claim is on the stock order again, still expected |
| 26 | Percent programme picked on an order without a list price | ACP asks for the list price first |
| 27 | Vendor that pays a programme is deleted | Refused |

## Open Source Check

Read on 2026-12-25: repository and package pages, file lists and licences. Nothing was installed.

| Project | Licence | What fits | Result |
|---|---|---|---|
| [OCA agreement_rebate](https://pypi.org/project/odoo-addon-agreement-rebate/) for Odoo | AGPL-3.0 | Rebate agreements with conditions; described for sales, not for money from a supplier | Bound to Odoo; no claim per car |
| [ERPNext](https://github.com/frappe/erpnext) | GPL-3.0 | Promotional schemes and pricing rules | Change a price, no claim against a manufacturer |
| [AutoDS](https://github.com/agilasoftph/autods) | MIT | Pricing strategy and targets of the manufacturer in the file list | No claim record found |
| Paid Odoo apps for vendor rebates | Not open source, or licence not checked | Claims with increments | Not usable |

**Result:** no open source part for claims per car found. Three small tables on top of the existing vendor credit notes.

## Open Points for the Tax Adviser

These belong in AUT-4493 and block nothing.

1. Is support a lower purchase price? Then the input VAT must be corrected ([§ 17 (1) UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html), DE). ACP follows the tax rate on the credit note and corrects nothing by itself. The Austrian rule was not checked.
2. **Or is it a payment of a third party for the sale to the customer?** The consideration also includes what somebody other than the customer pays for the supply ([§ 10 (1) sentence 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__10.html), DE). For a margin car this could raise the sales price for tax. The decision "never changes the margin VAT" assumes that this does not apply. Until it is confirmed, ACP shows a hint when a claim is added to a margin car.
3. In which month support belongs in the accounts when it is paid later. ACP shows it with the sale; this is a management view, not accounting.

## Out of Scope

Connection to manufacturer portals, automatic import of programmes, volume and annual bonuses, provision for expected support, commission of the salesperson, support for leasing and financing, matching from the bank page.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | C1 AUT-4546, C2 AUT-4553, C3 AUT-4556, C4 AUT-4561, C5 AUT-4563 |
| Needs | A0 and A5 of the vehicle order |
| Related | AUT-4487 (bonus and depreciation), AUT-4384 (categories of the opening import), AUT-3589 (late costs), AUT-3568 (margin VAT) |
| Tax adviser | AUT-4493 |
