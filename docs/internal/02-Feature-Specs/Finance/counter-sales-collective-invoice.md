---
title: "Monthly Collective Invoice for Counter Sales"
date: "2026-12-25"
module: Finance
status: accepted
status-note: "accepted for the Product Owner by Claude, 2026-12-25; tax points open (AUT-4493); slice 1 (flag, customer setting, permissions), slice 2 (handover with delivery note, list of unbilled deliveries), slice 3 (return before billing), slice 4 (preview, issue and PDF for one customer and month), slice 5 (month-end screen for all customers of a company), slice 6 (credit note, new billing after a billing error, reversal and the invoice readers) and slice 9 (structured e-invoice) implemented, flag off; slice 9 is not proven for 1,000 lines on the production validator"
linear-project: ""
linear-milestone: ""
tags: [feature-spec, finance, sales, invoice, parts]
---

# Monthly Collective Invoice for Counter Sales

## Summary

A business customer, for example a neighbouring workshop, fetches parts almost every day and wants one invoice per month. ACP hands over the goods with a delivery note, books the stock out at that moment and collects the deliveries. At month end accounting checks a preview and issues one invoice per customer, site and month.

This covers parts sales orders only. The collective invoice for workshop orders ([fleet spec](fleet-monthly-collective-invoicing.md), AUT-652) is a separate later step. The change to the invoice model is an amendment to [ADR-0032](../../01-ADR/2026-10-19-collective-workshop-invoice-sources.md).

## User Stories

- As a parts seller, I hand over goods with a delivery note and do not write an invoice each time.
- As accounting, I see all deliveries that are not billed, check them and issue the monthly invoices.
- As accounting, I can bill a customer earlier when needed.
- As a parts seller, I take back a part before the invoice, and it disappears from the amount.
- As a customer, I get one invoice on which I can find each of my delivery notes.
- As an owner, I can be sure that no delivery is billed twice or forgotten.

## Decisions

Decided by Claude for the Product Owner, 2026-12-25. The Product Owner confirmed the monthly collective invoice per customer, site and month on the same day; the details below were not confirmed one by one.

| No. | Decision |
|---|---|
| 1 | The customer has the setting "Sammelrechnung monatlich". It is off by default. Owner, admin and accounting can change it. |
| 2 | At handover ACP creates a delivery note and books the stock out. No invoice is created. |
| 3 | At month end there is a preview per customer and site, then one invoice that lists delivery note number, date and lines. Accounting or management (owner, admin) issues it. An earlier invoice is possible at any time: the same screen is opened for the current month up to today. |
| 4 | A return before billing reduces the amount. A later return needs a credit note. |
| 5 | The credit limit (AUT-4520) counts goods that are delivered but not invoiced. |
| 6 | Nothing can be billed twice, also when two people work at the same time. Unbilled deliveries are visible in a list and at month end (AUT-370). |
| 7 | The workshop collective invoice stays its own later step. |

Details that follow from these decisions:

| Topic | Rule |
|---|---|
| Price | Price, discount and VAT rate are fixed at handover. A later price change has no effect. |
| Month | One invoice contains deliveries of **one calendar month** only. Late deliveries of an older month get their own invoice. |
| One order, one delivery | A delivery covers one sales order. Goods that are not handed over go to a linked follow-up order (AUT-3373). |
| On account only | The setting is possible only for customers who pay "auf Rechnung" (AUT-4520). |
| Pay now | The seller can still choose "Rechnung sofort" for one order. It then runs as today. |
| Other customers | For customers without the setting nothing changes. Stock is booked out when the invoice is finalized. |
| Issuing | A person always issues. There is no automatic run. MCP tools, agents and the public API cannot issue. |

## How It Works Today

| Point | Code | Effect on this feature |
|---|---|---|
| Finalizing an invoice also books the stock out (`SALE_ISSUE`) | `apps/core-api/src/sales/invoice-finalization.service.ts`, `sales/helpers/invoice-inventory.helpers.ts` | Handover needs its own booking. The collective invoice must not book stock again. |
| One invoice per sales order | `Invoice` unique on `(tenant_id, sales_order_id)` in `apps/core-api/prisma/schema.prisma` | The collective invoice needs its own origin and link table. |
| Issuing needs a direct source document | `apps/core-api/src/invoices/invoice-snapshot-commit.service.ts`, `invoice-ownership.resolver.ts` | Ownership and locks must also work from deliveries. |
| Accounting cannot issue invoices. Of the customer it can change only the payment terms (`customer.payment_terms.update`), not the other fields | `apps/core-api/src/permissions/operation-helpers.ts`, `operation-table.sales.ts` | New permissions, see [Roles](#roles). |
| "Abzurechnen" lists completed orders without an invoice | `apps/core-api/src/sales/invoice-backlog.service.ts` | Gets a part for unbilled deliveries. |
| Cancelling, editing and picking only stop for `CANCELLED`, `INVOICED` or an existing invoice | `sales/sales-order/sales-order.service.ts`, `sales/helpers/sales-order-update.helpers.ts`, `sales/sales-order/sales-pick.service.ts` | A delivered order would be open to all three. See [Order state](#order-state). |
| Credit notes lock site, finance settings, then the original invoice | `credit-notes/credit-notes.service.ts`, `credit-note-reversal.service.ts` | For this origin the sales orders and deliveries come before the invoice. See [Lock order](#lock-order). |
| Reversal of a credit note looks for new billing only on workshop orders | `credit-notes/credit-note-reversal.rules.ts` | Needs a check for delivery lines. |

## Data Model

| Object | Content |
|---|---|
| `Customer.counter_collective_billing` | Boolean, default `false` |
| `SalesDelivery` | tenant, legal entity, site, sales order (unique), customer, frozen invoice recipient, delivery number (own series per legal entity and year; the prefix differs per legal entity, so the number is unique in the tenant, like invoice numbers in ADR-0051), delivery date (calendar day of the site, ADR-0045), time, user, optional text "Abgeholt von", idempotency key |
| `SalesDeliveryLine` | delivery, order line, part number and text, quantity and unit, unit price, discount, net amount, VAT rate, frozen revenue group and controlling codes (ADR-0052) |
| `SalesDeliveryStockBooking` | Link between a delivery line or a return and its stock bookings. One line can have several, because the goods can come from several bins. |
| `SalesDeliveryReturn` | delivery line, quantity, date, reason, user, idempotency key |
| `InvoiceDeliveryLine` | invoice, invoice line, delivery line, billed quantity and net; `released_by_credit_note_id`. **Partial unique index:** one unreleased row per delivery line |
| `Invoice.origin` | New value `COLLECTIVE_COUNTER`. No direct order link; at least one `InvoiceDeliveryLine` is required. |

- A delivery line is always billed with its whole open quantity. This keeps the uniqueness rule simple.
- `CreditNote` stores whether the goods came back or the invoice was wrong and the goods stay with the customer ("billing error").
- Delivery notes are not deleted. A wrong handover is corrected with a full return. `docs/deletion-policy.md` gets rows for the new tables. A customer with unbilled deliveries cannot be deleted or erased.

### Order state

`SalesOrderStatus` gets `DELIVERED`.

| Event | New state |
|---|---|
| Handover | `DELIVERED`. Nothing else sets this state, also not the general status update. |
| Collective invoice issued | `INVOICED` |
| Credit note for a billing error | Back to `DELIVERED`, if the order has an open quantity again. Otherwise it stays `INVOICED`. |
| That credit note is reversed | `INVOICED` |
| Everything is returned while nothing is billed | `CANCELLED` with the reason "vollständig zurückgegeben" |

A delivered order cannot be cancelled, edited (except notes), picked, invoiced on the normal path or changed by the general status update: `409 SALES_ORDER_ALREADY_DELIVERED`.

Slice 2 checks and updates every reader of this state: web, search, customer activity, MCP, public API, scanner integration, customer erasure and site deactivation. Customer erasure must block on it (`custom-fields/customer-erasure-blockers.ts` does not know it). Site deactivation and the vehicle history (`vehicle/vehicle-detail-history.query.ts`) already treat every state except `INVOICED` and `CANCELLED` as open. This is right for `DELIVERED`, because the order is not billed yet; a test for each keeps it that way.

### Lock order

Handover, return, issuing, credit note and its reversal all lock in this order:

> legal entity → site → finance settings → sales orders by id → deliveries by id → invoice → number series

This is the order of ADR-0023 with deliveries added. Actions on an order that lock only site and order fit into it. Credit notes and their reversal already use it (`CreditNotesService.lockForCredit`): site, finance settings, invoice.

Payments use the same order: site, then finance settings (`lockSitesBeforeFinanceSettings`). Some other paths still lock the site `FOR UPDATE` while number allocation holds the finance settings, so a deadlock stays possible. Handover, return, issuing, credit note and reversal of this origin therefore repeat the whole transaction up to two times when the database reports a deadlock (`common/prisma/is-retryable-transaction-error.ts`). The idempotency key or the version check prevents a double booking. After that the user gets `409` with the request to try again. A test runs a handover and a payment at the same site at the same time.

### Amounts

1. The net amount per line is rounded to cents at handover, with the calculation that invoices use today.
2. Open quantity = delivered − returned before billing − credited for returned goods. Open net = line net × open quantity ÷ delivered quantity, rounded to cents.
3. VAT is calculated **once per VAT rate on the sum of the open net amounts**, as in today's invoices. It is not the sum of rounded VAT per line.

Rule 3 differs from the workshop collective invoice, which adds amounts already approved per order. A counter delivery has no approved VAT amount of its own.

## Screens and Flow

### 1. Customer

In the payment section of the customer: switch "Sammelrechnung monatlich". It cannot be on for a customer with payment "sofort". Switching it off affects new handovers only. Deliveries that already exist stay in the list and are billed.

While the platform flag is off, customer answers of the API do not contain the setting. If the flag is switched off after use, the customer history and the audit log still show the changes made while it was on, because they record what really happened.

### 2. Handover

1. The seller opens a confirmed, started or completed order and chooses "Übergeben". The dialog shows the lines and the total. The delivery date is always today.
2. ACP takes the locks and checks fiscal lock date, stock, customer block and credit limit. An order with an invoice, also a draft, is refused with the existing error `SALES_ORDER_HAS_INVOICE`.
3. In one transaction ACP uses up the picks, books the stock out at average cost, freezes prices and VAT rate, assigns the delivery number and sets the order to `DELIVERED`.
4. The delivery note is printed. It shows **no prices**. For a delivered order the print menu of AUT-3371 offers only this numbered delivery note, not a second one without a number.

Lines without a stock item, for example a fee, are delivered without a stock booking. An order for a loan car fee uses the normal invoice, because its price is a fixed gross price.

If the answer is lost and the user tries again, the same idempotency key returns the same delivery.

### 3. Return before billing

On the delivery: "Rückgabe", quantity, reason, storage bin. The part comes back at its original cost, and the open amount falls. The booking is a positive `SALE_ISSUE`. It must not be an `ADJUSTMENT`, because the accounting export would treat it as a stock correction, and not a `PURCHASE_RECEIPT`, because nothing was purchased.

- The return names the original stock bookings through the link table. It does not use `reversal_of_transaction_id`: that field is unique, so a second partial return would fail.
- If the original cost is unknown, the return is booked without a cost and appears in the list of unvalued stock.
- The parts turnover report (`workshop/workshop-kpi-parts-turnover.helpers.ts`) counts only outgoing quantities today. It must subtract these returns.
- The stock history (`inventory/ledger-reference.ts`) links delivery and return to the delivery note. It needs a new kind, because `DELIVERY_NOTE` there means a supplier's paper.

A wrong price is corrected with a full return and a new handover from a new order. The new delivery has today's date, so prices should be checked before the month ends.

### 4. List "Geliefert, nicht abgerechnet"

A tab in "Abzurechnen", with customer, site, month, number of deliveries, net, gross and age. Deliveries from a finished month are marked. The total appears in the month-end checklist (AUT-370).

### 5. Month end

1. Accounting opens "Sammelrechnungen" and chooses company and month.
2. The preview shows one row per invoice recipient and site: deliveries, returns, net, VAT per rate, gross and problems. In Austria an invoice above EUR 10,000 to a company cannot be issued without its VAT ID (`AT_RECIPIENT_UID_REQUIRED`); the preview shows this before issuing.
3. Accounting opens a row to see all lines and issues one or several rows. A row always contains all open deliveries of the month, except when the [size limit](#protection-against-double-billing) splits a group into several rows.
4. Each invoice is its own transaction. If one fails, the others stay valid, and the failed row shows the reason.
5. PDF, e-mail, due date and open item work as for every invoice. The payment term starts on the invoice date.

For an early invoice accounting opens the same screen for the current month. It then contains the deliveries up to today.

Rules of the screen (AUT-4540):

- It covers only the sites the user can access, and it is paged. Every page can be reached.
- The value for returns is the net of the goods that came back from the deliveries of this invoice. A delivery that came back completely is `CANCELLED` and is not shown.
- A customer who is blocked for invoicing cannot be part of a run of several rows. The owner opens the row and issues it alone, with a reason.

### Invoice layout

Lines are grouped under "Lieferschein LS-2026-000123 vom 03.12.2026". Each line shows part number, text, quantity, price, discount, net and VAT rate. Returned pieces are not shown; only the open quantity counts.

### Protection against double billing

1. The preview has a fingerprint of its lines and amounts. If a return, another invoice or a change of the recipient changed them, issuing stops with `409 COLLECTIVE_PREVIEW_STALE`, and the preview is loaded again.
2. All actions use the same [lock order](#lock-order).
3. The partial unique index is the last protection in the database.
4. The idempotency key returns the first invoice after a repeated click.

One invoice can hold at most 250 deliveries and 1,000 lines. The fleet spec names 500 and 5,000, but a PDF of that size takes longer than the 15 seconds of the renderer (measured in [ADR-0055](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md)). A larger group becomes several invoices, in the order of delivery date and number. The preview shows them as separate rows. A delivery is never divided. One issue holds the finance lock of the tenant, and other invoices wait at most 5 seconds for it. The whole request for the largest invoice took 1.8 seconds in CI; an e2e test fails above 10 seconds.

## Roles

| Action | Owner, admin | Accounting | Sales | Others |
|---|---|---|---|---|
| Change the customer setting | yes | yes | no | no |
| Hand over, return | yes | no | yes | no |
| See unbilled deliveries | yes | yes | yes | no |
| Preview and issue | yes | yes | no | no |

Two new operations are needed: one for this customer field (`customer.collective_billing.update`) and one for issuing a collective invoice (`invoice.collective.issue`). The platform flag is `Tenant.counter_collective_billing_enabled`; only super admins switch it. The first follows the pattern of `customer.payment_terms.update`, which has the same roles. It stays a separate operation, because it decides how a customer is billed and not when the customer pays. Accounting does not get the general right to edit customers or issue other invoices. Site access applies everywhere. Credit notes keep their roles (ADR-0047).

## Edge Cases

| Case | Behaviour |
|---|---|
| Delivery on the last evening of the month | The calendar day of the site counts, not UTC. |
| Delivery of an old month is found later | Own invoice for the old month with today's invoice date. The screen warns that VAT may belong to the old month. Austria: when the billed month is before the month that precedes the invoice. Germany: when it is before the month of the invoice. See [VAT period](#law). |
| VAT rate changes on the first day of a month | Two invoices, because each covers one month. |
| VAT rate changes within a month | One invoice with one total per VAT rate. The rate of the delivery day counts. |
| Price or discount changes after handover | No effect on existing deliveries. |
| Price was wrong at handover | Full return and a new handover, see [Return before billing](#3-return-before-billing). |
| Part of a line is returned before billing | The open quantity is billed. |
| Everything is returned before billing | Nothing to bill. The order becomes `CANCELLED` with the reason "vollständig zurückgegeben". |
| Return after billing | Credit note for the one original invoice (ADR-0023). Stock comes back with the existing separate booking. |
| Goods delivered in December, returned in January before billing | The December invoice contains the open quantity only. The stock comes back on the January date. See the tax points. |
| Customer is blocked for invoicing or completely | Handover is refused. Only an owner can override with a reason, as today. Existing deliveries stay in the list. Issuing their invoice needs the same override. |
| Customer has another invoice recipient | The recipient is fixed at handover. The preview groups by recipient and shows who collected the goods. |
| Two sites deliver to one customer | Two invoices. |
| Invoice was issued with a wrong recipient | Credit note over the **whole remaining amount** as a billing error. In the same transaction the lines become billable again, without quantities already credited for returned goods. The user chooses the correct recipient on the page of the credit note, for all deliveries it released and that are not billed again; old and new go to the audit log. A credit note for returned goods never opens a line. |
| Price reduction after billing | A credit note with the first choice, "goods returned or price reduction". It opens no line. After a later billing error the new invoice bills the full frozen price, so the reduction must be granted again. |
| Stock return on a credit note for a billing error | Refused, because the goods stay with the customer: `409 CREDIT_NOTE_GOODS_STAY_WITH_CUSTOMER`. The page does not offer it. |
| A credit note for a billing error is reversed | If one of its lines is billed again: `409 CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED`. If one of its lines was returned in the meantime: `409 CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED`, because the old invoice would contain goods that came back. Otherwise the lines belong to the old invoice again and the orders are `INVOICED`, in the same transaction. |
| A credit note for returned goods is reversed after a billing-error credit note on the same invoice | Refused while the billing-error credit note is valid: `409 CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS`. Otherwise the old invoice and the new billing would contain the same goods. |
| A credit note for returned goods is reversed after the goods were booked into stock | Refused for a collective invoice: `409 CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED`. The goods would be in stock and on a valid invoice. |
| Two customer records are merged | Unbilled deliveries move to the remaining customer, also where the merged one is the recipient. Issued invoices keep their snapshot. The remaining customer keeps its own setting. |
| Handover in a locked period | Refused, as for other stock bookings with a fiscal effect. |
| Reverse charge, export or intra-community supply | Not in the first version. ACP offers the normal invoice. |
| Switch off with open deliveries | Deliveries stay and must be billed. |

## Credit Limit

For AUT-4520 the used amount is, gross and over all sites of the company:

> open invoices + delivered and not invoiced + confirmed orders not yet delivered or invoiced

The invoice recipient counts. An order moves from the third part to the second at handover. It never counts in both.

## Law

Own research, sources read on 2026-12-25. **Not reviewed by a tax adviser.**

| Topic | Austria | Germany |
|---|---|---|
| Several deliveries on one invoice | For supplies billed in sections, the billing period is enough if it is not longer than one calendar month: [§ 11 (1) no. 3 d UStG](https://www.jusline.at/gesetz/ustg/paragraf/11). ACP still prints each date. | An invoice may consist of several documents if one names all the others and shows the totals. The calendar month is enough as time of supply: [§ 31 (1) and (4) UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__31.html). ACP prints all details on the invoice itself. |
| Deadline | Six months: [§ 11 (1) UStG](https://www.jusline.at/gesetz/ustg/paragraf/11) | Six months: [§ 14 (2) UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html) |
| VAT period (agreed payments) | End of the month of supply. It moves by one calendar month if the invoice is issued after that month: [§ 19 (2) no. 1 a UStG](https://www.jusline.at/gesetz/ustg/paragraf/19) | End of the return period in which the supply was carried out. The invoice date does not move it: [§ 13 (1) no. 1 a UStG](https://www.gesetze-im-internet.de/ustg_1980/__13.html) |
| VAT rate | Rate of the day of supply (assumption, row 6 of AUT-4493) | A change applies to supplies carried out from its start: [§ 27 (1) UStG](https://www.gesetze-im-internet.de/ustg_1980/__27.html) |
| E-invoice | A general B2B duty was not found; search results name only federal bodies. **Not verified** in an official text. | See below |

**Germany, e-invoice.** Paper or another electronic format is allowed until 31 December 2026 for supplies of 2025 and 2026. For supplies of 2027 it is allowed until 31 December 2027 only if the issuer's turnover of the previous year was at most EUR 800,000. With the recipient's consent, invoices for supplies of 2027 may also be sent by EDI until that day ([§ 27 (38) UStG](https://www.gesetze-im-internet.de/ustg_1980/__27.html)). Read literally, an invoice sent in January 2027 for December 2026 is no longer covered by the first exception.

A trade publication reports that the German finance ministry, in its letter of 15 October 2026, wants quantity and time of supply in the structured part of an e-invoice, and that a reference to a delivery note is enough only for other invoices ([Neufang Akademie](https://online.neufang-akademie.de/download/artikel/7891)). The letter itself was **not read**. ACP therefore writes the delivery date (BG-26, start and end are the same day) and the quantity into **each XML line**. The delivery note number goes into the line note (BT-127), because Peppol BIS allows only one delivery note reference per invoice ([Peppol BIS 3.0](https://docs.peppol.eu/poacc/billing/3.0/syntax/ubl-invoice/cac-DespatchDocumentReference/)).

If a structured e-invoice is required and ACP cannot create it, issuing is blocked before a number is used. The preview and the month-end screen already show missing data and lines that cannot be written. The official rules run only when the invoice is issued.

| Point | Rule (AUT-4542) |
|---|---|
| Seller and VAT rates | Only a German seller with 19 % or 7 %. Every other rate is refused, also the 16 % of case 14. |
| Units | A unit without a code for e-invoices, for example `m` or `set`, is refused. The preview names the line. |
| Labour | The quantity is hours. The line gets the unit hour, which is also printed on the PDF, in Austria too. |
| Fee line without an article | It has no unit, so it blocks the whole monthly invoice. This must be decided before use in Germany. |
| Recipient data | Buyer reference, electronic address and format come only from the stored data of the invoice recipient. ACP writes no purchase order number (BT-13). |
| Credit note | It is a structured credit note (381). XML and PDF show the delivery notes of the credited lines. Its reversal is not available (`CREDIT_NOTE_REVERSAL_E_INVOICE_UNSUPPORTED`). |

**Condition before use in Germany.** The check of an invoice with 1,000 lines must be measured on the production validator and stay clearly below its limit of 2.5 seconds. A check that takes longer answers `503`, restarts the validator that all e-invoices share, and fails again every time. If the time is close to the limit, first raise it in the service (`VALIDATION_TIMEOUT_MS` in `infra/einvoice-validator`) and in ACP (`EINVOICE_VALIDATOR_DEADLINE_MS`). Until this is measured, slice 9 is not proven for 1,000 lines. The measurement belongs to gate G1 in the [validator README](../../../../apps/core-api/einvoice-validator/README.md).

## Relation to the Workshop Collective Invoice

| Part of ADR-0032 | Counter sales |
|---|---|
| Explicit origin, no direct order link, snapshot v3 with a source list | **Shared.** Whoever builds first creates the base. |
| One site, recipient and legal entity per invoice | Shared |
| Database rule that a source is billed once | Same principle, own table on delivery lines |
| No second stock booking, one invoice number, credit per original invoice | Shared |
| VAT | Different: calculated once per rate |
| New billing after a full credit of the rest | Different: possible after a billing error |
| Cost bearers, split payers, readiness, approval profile, stored run | Not needed |

A customer with both kinds gets two invoices. One invoice never mixes workshop orders and counter deliveries.

## Slices

Each slice can be merged alone. The platform flag for this feature stays off until slices 1 to 6 are done, so goods can never be delivered without a way to bill them.

| Slice | Content | Needs |
|---|---|---|
| 1 | Flag, customer setting, two permissions, audit entry | – |
| 2 | Delivery tables and number series, handover with stock booking, delivery note, list of unbilled deliveries | 1, AUT-3371, AUT-3373, AUT-4437 |
| 3 | Return before billing | 2 |
| 4 | Origin `COLLECTIVE_COUNTER`, snapshot v3, link table, preview and issue for one customer and month, PDF | 2, 3 |
| 5 | Month-end screen for all customers of a company | 4 |
| 6 | Credit note, new billing after a billing error, reversal, and all readers of invoices: receivables, revenue reports, accounting export, public API, MCP | 4 |
| 7 | Period of supply in the accounting export ([ADR-0058](../../01-ADR/2026-12-25-bookkeeping-outside-acp.md)) | The general export field needs nothing. Only its use for this invoice needs 4; needed before use in Germany |
| 8 | Credit limit, rule "only auf Rechnung", month-end checklist | 2, AUT-4520, AUT-370 |
| 9 | Structured e-invoice for this origin | 4 and the structured invoice writer of [ADR-0054](../../01-ADR/2026-12-22-structured-e-invoicing.md); needed before use in Germany |

- The credit limit warning at the handover and the rule "only auf Rechnung" come with slice 8. Handover works without them until then. A delivered order already counts in the used amount since slice 2.
- The stock bookings of a handover carry the delivery number, not the invoice number. The gross profit report therefore finds the cost of a collective invoice over its delivery lines (`gross-profit.delivery-cost.ts`).
- The list of unbilled deliveries loads only when the tab is open, in pages of at most 50 groups (AUT-4540).
- The feature is not switched on for a German company before slices 7 and 9 are done and the [validator time](#law) is measured.
- Slice 9 gets its own issue. AUT-4297 covers the workshop collective invoice and requires AUT-652.

## Acceptance Cases

Customer W has the setting on. Site A, Austria, 20 % VAT, unless stated otherwise.

Deliveries in December 2026:

| Delivery | Date | Goods | Net |
|---|---|---|---|
| LS 1 | 3 Dec | 4 filters at EUR 12.50 | 50.00 |
| LS 2 | 10 Dec | 2 brake discs at EUR 80.00, less 10 % | 144.00 |
| LS 3 | 29 Dec | 1 battery at EUR 120.00 | 120.00 |

1. **Default:** a new customer has the setting off. An order is finalized as today, with stock booked out by the invoice.
2. **Handover:** 10 filters are in stock. After LS 1 there are 6. No invoice and no open item exist. The delivery note shows no price.
3. **Month end:** the invoice shows LS 1 to LS 3 with date and lines: net 314.00, VAT 62.80, gross 376.80. Stock does not change. For a German seller at 19 % the same goods give net 314.00, VAT 59.66, gross 373.66, and the structured e-invoice passes the official rules.
4. **Return before billing:** one brake disc comes back. Net 242.00, VAT 48.40, gross 290.40. The disc returns at its original cost.
5. **Return after billing:** the battery comes back after case 3. Credit note: net 120.00, VAT 24.00, gross 144.00. The delivery line is not billable again.
6. **Rounding:** three deliveries of net 0.33 give net 0.99, VAT 0.20, gross 1.19. VAT per line would wrongly give 0.21.
7. **Partial return with rounding:** a line of 3 pieces has net 10.00. One piece comes back. Open net 6.67.
8. **Price change:** the filter price rises to 14.00 on 5 December. LS 1 stays at 50.00.
9. **Two users:** two people issue the same preview at the same time. One invoice and one number exist. The other person gets `409`.
10. **Return against issue:** a return is saved after the preview was opened. Issuing gives `409 COLLECTIVE_PREVIEW_STALE`.
11. **Repeated click:** the same idempotency key returns the same delivery or invoice. Stock is booked once.
12. **Early invoice:** on 15 December accounting opens the month-end screen for December. It contains LS 1 and LS 2: net 194.00, VAT 38.80, gross 232.80. At month end only LS 3 is left: 120.00, 24.00, 144.00.
13. **Month boundary:** a delivery on 31 December at 23:30 local time belongs to December. One at 00:10 belongs to January.
14. **Rate change within a month (Germany, invented example):** net 100.00 at 19 % and net 100.00 at 16 % in one month give VAT 19.00 and 16.00, gross 235.00. A structured e-invoice with the rate of 16 % is refused.
15. **Two sites:** deliveries from site A and site B give two invoices.
16. **Setting off:** the setting is switched off on 12 December. LS 1 and LS 2 stay in the list and can be billed.
17. **Block:** W is blocked for invoicing. A seller cannot hand over goods. An owner can, with a reason. The reason is in the audit log.
18. **Credit limit:** the limit is 1,000.00. Open invoices 400.00, delivered and not invoiced 376.80, confirmed orders 120.00: used 896.80. A new order of 150.00 gives 1,046.80 and a warning of 46.80 above the limit.
19. **Wrong recipient:** the invoice of case 3 is credited in full as a billing error. LS 1 to LS 3 are billable again, their orders are `DELIVERED`, and stock is unchanged. After the correct recipient is chosen, a second invoice of 376.80 can be issued.
20. **Roles:** accounting can switch the setting and issue the collective invoice, but cannot change the customer's address or issue another invoice. Sales can hand over but not issue.
21. **Delivered order is closed:** creating a normal invoice, cancelling, changing a line, picking and setting another state each give `409 SALES_ORDER_ALREADY_DELIVERED`. Changing the notes works.
22. **Export (Germany):** deliveries of December, invoice dated 4 January. The export carries the period of supply December.
23. **Part of the run fails:** three rows are issued and the second has an incomplete address. Rows 1 and 3 get an invoice. Row 2 gets no number and shows the reason.
24. **Billing error after a return:** after case 5 the rest of the invoice is credited as a billing error: net 194.00, VAT 38.80, gross 232.80. Only LS 1 and LS 2 are billable again. The order of LS 3 stays `INVOICED`. A stock return on this credit note is refused.
25. **Reversal:** the credit note of case 19 is reversed before new billing: the lines belong to the old invoice again. After new billing the reversal gives `409 CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED`. This case is not available for a structured credit note.
26. **Order with a draft invoice:** handover is refused with `SALES_ORDER_HAS_INVOICE`. Stock is unchanged.
27. **Two partial returns:** of 4 filters 1 comes back and later 1 more. Open net is 25.00. The parts turnover report counts the cost of 2 filters.
28. **Reversal in the wrong order:** after case 24 the credit note of case 5 is reversed. This gives `409 CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS`. Nothing changes.

## Open Points for the Tax Adviser

To be added to AUT-4493. Until there is an answer, ACP is built as written here.

1. Germany: is VAT for December deliveries declared in December when the invoice is dated January, and how does the office want it in the import (document date, date of supply, tax period)?
2. Austria: is the shift of one month under § 19 (2) UStG applied to these invoices?
3. Goods returned after the end of the month but before the invoice: does the reduction belong to the month of supply or of the return?
4. Germany: which format must an invoice have that is issued in January 2027 for December 2026?
5. Is the date of supply per XML line enough, with the delivery note number as text?
6. Year end: does the office book delivered but unbilled goods as a receivable from the list?
7. How long must delivery notes be kept if the invoice contains all details? ACP keeps them as long as the invoice until there is an answer.

## Later

Left out of version 1 to keep it simple:

- Correcting a price on an unbilled delivery line. Today: full return and new handover.
- A button "Jetzt abrechnen" on the customer page. Today: month-end screen for the current month.
- Leaving out single deliveries in the preview.

## Out of Scope

- Workshop orders, vehicle sales, and mixing them with counter sales
- Weekly or other billing periods; an early invoice covers the need
- Automatic issuing without a person
- One invoice over several sites or legal entities
- Reverse charge, export and intra-community supplies
- A signature on a screen at handover
- Import of open delivery notes from the old system

## Linear Tracking

| Slice | Issue |
|---|---|
| 1 | AUT-4526 |
| 2 | AUT-4530 |
| 3 | AUT-4534 |
| 4 | AUT-4537 |
| 5 | AUT-4540 |
| 6 | AUT-4541 |
| 7 | AUT-4535 |
| 8 | AUT-4538; related: AUT-4520, AUT-370 |
| 9 | AUT-4542, next to AUT-4297 |
| Needed before | AUT-3371, AUT-3373, AUT-4437 |
| Tax adviser | AUT-4493 |
| Workshop collective invoice | AUT-652 |
