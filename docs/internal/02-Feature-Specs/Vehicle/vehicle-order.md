---
title: "Vehicle Order Without a VIN (Fahrzeugbestellung)"
date: "2026-12-25"
module: Vehicle
status: accepted
status-note: "accepted for the Product Owner by Claude, 2026-12-25; tax points open (AUT-4493); not implemented"
linear-project: ""
linear-milestone: ""
tags: [feature-spec, vehicle, purchase, sales]
---

# Vehicle Order Without a VIN (Fahrzeugbestellung)

## Summary

A dealership orders new cars months before they arrive. At that time there is no VIN, and ACP has no place for the car: a purchase needs a VIN, and a sale needs a car in stock. This spec adds an own record, the vehicle order. It holds the configuration, the supplier, the dates and, for a customer order, the agreed price and the signed order. When the car arrives, the order becomes the normal purchase and the normal sale. Nothing is typed twice.

Related: [stock trading](vehicle-stock-trading.md), [sale lines](vehicle-sale-lines.md), [manufacturer support](manufacturer-sales-support.md), [ADR-0016](../../01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md).

## User Stories

- As a salesperson, I order a car for a customer or for stock and see when it will arrive.
- As a salesperson, I give an ordered stock car to a customer without a new record.
- As a sales manager, I see every morning which cars are late and which arrive this month.
- As back office, I receive the car and find purchase and sale already filled in.
- As accounting, I see which deposits belong to cars that have not arrived.

## Decisions

Decided by Claude for the Product Owner, 2026-12-25.

1. The order is an own record. The VIN is optional. One order is one car.
2. An order is for stock or for a customer. A stock order can be given to a customer later.
3. The order becomes the normal purchase and, for a customer, the normal sale. It stays linked to both.
4. The list has the filters "overdue", "arrives this month" and "for customer / for stock".
5. Version 1 has no manufacturer interface. Numbers and dates are typed or imported as CSV.
6. A cancellation needs a reason and a decision about the deposit.

**Two steps instead of one.** A VIN is often known weeks before the car is there. The code books a purchase only on receipt (`executeReceivePurchaseTx`), and `VehicleSale.vehicle_id` is required and must point to a car that is `IN_STOCK` or `RESERVED`. Therefore:

- **VIN, price and model year known:** ACP creates the draft purchase.
- **Car received:** ACP books the purchase, reserves the car for the customer and then creates the draft sale.

## Current State

Read in the code on 2026-12-25 (`main` at `c25267cd`).

- `CreateVehiclePurchaseDto` requires VIN, make, model, year and price.
- `VehiclePurchase.purchase_price` is required and at least 0.01; `year` is required too.
- A received purchase cannot be reversed while the car is reserved (`VEHICLE_PURCHASE_REVERSAL_RESERVED`). A sale draft has no cancel action, although the status `CANCELLED` exists.
- Draft purchases already appear as "ordered" rows in the stock list. `VehicleStockStatus.ON_ORDER` exists but is not written on receipt.
- A deposit exists only as an amount on the reservation of a stock car (AUT-4444).
- For `VAT_SHOWN`, `VehiclePurchase.purchase_price` is the **gross** amount of the supplier's invoice.

## Data Model

New table `vehicle_orders`, owned by tenant and site:

| Field | Rule |
|---|---|
| `order_number` | Own number range, prefix `VO-{YYYY}-` in the finance settings |
| `status` | `DRAFT`, `ORDERED`, `VIN_ASSIGNED`, `RECEIVED`, `CANCELLED` |
| `make`, `make_brand_id`, `model` | Make and model required |
| `variant`, `color`, `interior`, `model_year` | Optional; the year is required when the purchase is created |
| `inventory_role` | `NEW` (default) or `DEMO`. Used cars use the normal purchase |
| `list_price_net` | Optional |
| `expected_purchase_price_net` | Optional, **net** |
| `expected_tax_basis` | `VAT_SHOWN` (default) or `EU_TAX_FREE` |
| `vendor_id`, `supplier_order_number` | Vendor required from `ORDERED`; the number is unique per vendor and brand when set |
| `customer_id`, `agreed_price_gross`, `seller_employee_id` | Customer order only. The price is required as soon as a customer is set, because a sale needs a price |
| `contract_date` | Day on which the customer signed the binding order. The [NoVA transition rule](nova-calculator.md#which-legal-snapshot-applies) needs it; it is copied to the sale |
| `promised_date` | Date promised to the customer |
| `expected_date` | Current date from the supplier |
| `vin` | Optional, same check as the purchase |
| `vehicle_purchase_id`, `vehicle_sale_id` | Links, each unique |
| `cancelled_at`, `cancel_reason` | Set together |

| New table | Content |
|---|---|
| `vehicle_order_options` | Position, optional manufacturer code, text, optional net list price. At most 200 rows and 200 characters per text, so that every option fits on the car after AUT-4385 |
| `vehicle_order_date_changes` | Kind (promised or expected), old date, new date, reason, source (`MANUAL`, `IMPORT`), user, time. Never changed or deleted |
| `vehicle_order_documents` | Signed order as PDF: file, checksum, size, version, signing date, user. Never overwritten |

- Dates are calendar days without a time ([ADR-0045](../../01-ADR/2026-12-13-pure-date-values.md)). "Today" is the day in the time zone of the site.
- No `Vehicle` row exists before the receipt. An order never counts in the stock value or the days in stock.
- History and audit log store the ID of a former customer, not the name.
- An order that is not `RECEIVED` or `CANCELLED` blocks the deactivation of its site, as open purchases and sales do.
- `docs/deletion-policy.md` gets the new tables: only a `DRAFT` without a document, deposit or link can be deleted.
- [ADR-0016](../../01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md) knows only purchase and sale as documents. Slice A1 adds a short amendment: the order is a document **before** them and writes no ledger row.

## Flow

| Step | What happens |
|---|---|
| Create | `DRAFT`, saved automatically |
| "Bestellt" | Vendor required. `ORDERED` |
| Give to a customer | Customer and agreed price are added. The audit log records it |
| Upload signed order | PDF is stored. Price, customer and configuration are then locked. List price and expected purchase price are not part of this lock, because the customer does not sign them |
| Change after signing | "Bestellung ändern" with a reason opens them again. The page shows "new signature needed" until a new PDF is stored. Old PDFs stay |
| Enter VIN | The VIN is stored. If expected price and model year are known, a draft purchase is created and the status is `VIN_ASSIGNED`. If one is missing, the status stays `ORDERED`, no purchase is created, and the page names the missing field. The save that adds the last missing field creates the purchase |
| Receive | The normal receipt. In the same transaction the order becomes `RECEIVED` and, for a customer order, the car is reserved for the customer. The draft sale follows in a second step |

**Draft purchase.** Vendor, make, model, year, colour, VIN, role and tax basis are taken over. ACP converts the net price: with `VAT_SHOWN` it adds the VAT of the site's country, with `EU_TAX_FREE` it takes the amount as it is. The page shows both values, so that net and gross are never mixed. The user corrects the price from the supplier's invoice. The order keeps the expected price and shows the difference.

**Draft sale.** Customer, salesperson, price and lines come from the order. The contract, the reservation and the deposit refer to the same customer. A salesperson who is no longer active is left empty.

**Options.** On receipt the options become equipment lines of the car, with their manufacturer code, for stock and customer orders alike (slice A4). Today a car accepts only 50 free-text lines without a code, so slice A4 needs AUT-4385.

**The receipt never fails because of the sale.** If the draft sale cannot be created, purchase and reservation stay booked. The order shows "sale missing" with the reason and the button "Verkauf anlegen". The button never creates a second sale.

**The draft purchase belongs to the order.** Deleting or cancelling it, moving it to another site and changing its VIN are refused outside the order. The site of an order can change only while there is no draft purchase.

**Undo before the receipt.** The VIN can be removed with a reason. The draft purchase is cancelled and the order is `ORDERED` again.

**Undo after the receipt.** Owner and admin reverse the received purchase, as today. ACP says that the reservation and the draft sale will end, and the user confirms this. One transaction then

1. releases the reservation,
2. sets the draft sale to `CANCELLED`, with the rules of slice A0,
3. reverses the purchase with the existing counter entry,
4. clears both links on the order and keeps them in the history,
5. sets the order to `ORDERED` without a VIN. Customer, price and lines stay. A deposit goes back to the order.

It is refused while the sale is invoiced or was taken back, while an internal order is open, and in a locked period. These checks exist today. Only the check "reserved" changes, and only for the customer of the order.

## Cancel a Vehicle Sale Draft (Slice A0)

Useful without vehicle orders, therefore the first slice.

- "Verkauf stornieren" on a `DRAFT` sale needs a reason. The sale becomes `CANCELLED`, which is final. An invoiced sale is taken back with a credit note, as today.
- In the same transaction the reservation for this buyer ends. A reservation for somebody else is not touched.
- The draft of a trade-in is removed, as "remove trade-in" does today.
- If the reservation has a deposit amount, the page shows it before the confirmation, and it stays in the audit log. With AUT-4444 the decision on the deposit comes first.
- A stored contract PDF stays. An open internal order also stays; see the [sale lines](vehicle-sale-lines.md).
- If the sale came from an order, the order stays `RECEIVED` and shows "sale cancelled". "Verkauf anlegen" creates a new draft from it.

## Dates

- **Overdue:** not received or cancelled, and the expected date or the promised date is before today. The row says which one.
- **At risk:** the expected date is later than the promised date. This is a mark in the list, not a filter of its own.
- **Arrives this month:** open order with the expected date in the current calendar month.
- An order without an expected date shows "no date". It is never counted as on time.
- A change of the promised date needs a reason. ACP does not inform the customer by itself.

## Screens

- New page "Bestellungen" in the vehicle stock area. Columns: number, car, customer or "Lager", supplier, supplier order number, promised, expected, status.
- Order page: car, customer, supplier, dates with history, documents, links to purchase and sale. The next step is one button at the top right.
- "Kopieren" creates further orders with the same configuration, without customer, VIN, number, dates and documents.
- The draft purchase stays in the stock list and shows its order number.

**CSV import.** Two uses with one file: new orders, and new dates for known orders. The key is vendor, brand and supplier order number. A known order gets only expected date and VIN; other differences are shown and not written. A dry run comes first. The same file twice changes nothing. Ordered cars of the old system can be taken over with this file.

## Roles

| Action | Roles |
|---|---|
| Read | Owner, admin, sales, accounting; demo user as for sales |
| Create, change, enter VIN, cancel without a deposit; cancel a sale draft | Owner, admin, sales |
| Receive | As the purchase today: owner, admin, sales |
| Reverse a received purchase | As today: owner, admin |
| Record or pay back a deposit | As for payments ([ADR-0050](../../01-ADR/2026-12-14-sales-no-settlement-record.md)) |
| CSV import | Owner, admin, as other imports |

- The expected purchase price is visible to users who may record purchases or read vehicle costs. Accounting sees the order without it, unless it has one of these rights.
- Technicians have no access. An order of another site or tenant is "not found".

## Cancellation and Deposit

Two different cases before the receipt, two actions. After the receipt, the sale draft is cancelled (A0).

| Case | Result |
|---|---|
| **Customer withdraws** | The supplier still delivers. Customer and price are removed, the order becomes a stock order. The reason and the old customer stay in the history |
| **Order cancelled at the supplier** | `CANCELLED`, final. For a customer order this also ends the customer's part |

- A reason is always required.
- With a deposit the user must first choose: paid back, or kept as credit of the customer. Until this is recorded, neither action can be finished. ACP does not offer "keep as compensation"; the law on this was not checked.
- The deposit record itself comes from AUT-4444. This spec only adds the vehicle order as a thing it can belong to. On receipt it moves to the reservation and the sale; it is never copied.
- At the cash register a deposit is possible after AUT-4501. Until then the customer pays by bank transfer.
- A supplier fee for a cancellation is a normal supplier invoice.

## Edge Cases

- **VIN already in stock or in another open order:** refused, with a link to the other record.
- **VIN of a former customer car:** the existing vehicle is reused on receipt, as today.
- **Different car delivered:** the user corrects the draft purchase. The order keeps what was ordered and shows the difference. For a customer order the sale has a warning until somebody confirms it.
- **Price or model year unknown when the VIN arrives:** the VIN is stored, the order stays `ORDERED`. A receipt is possible only after both are entered.
- **Customer blocked or merged:** the same rules as for a sale. A merge moves the order.
- **Customer data:** an order that is not `RECEIVED` or `CANCELLED` blocks the erasure of its customer. Orders and signed PDFs are part of the customer data export. Erasure also covers former customers in the history. The delete check of a customer and the undo of a customer import count orders. The delete check of a vendor counts them too (slice A1); the vendor row in `docs/deletion-policy.md` is extended. How long a signed order must be kept was not checked.
- **VAT rate changes before delivery:** the agreed gross price stays; ACP shows a warning. Which rate counts is row 6 in AUT-4493.
- **Two users act at once:** status changes are guarded; the second one gets "changed in the meantime".
- **Sale draft cancelled after receipt:** the car stays in stock and is free again.

## Slices

| Slice | Content | Needs |
|---|---|---|
| A0 | Cancel a vehicle sale draft, with reservation and trade-in draft | – |
| A1 | Record, number, options, dates with history, list with filters, cancel without a deposit, site deactivation check, vendor delete check, ADR amendment | – |
| A2 | CSV import with dry run | A1 |
| A3 | Customer order: assign, agreed price, signed PDF, withdraw; customer data export, erasure, delete check, import undo | A1 |
| A4 | VIN creates the draft purchase, receipt closes the order, copies the options and reserves the car, undo | A1, A3, AUT-4385 |
| A5 | Receipt creates the draft sale, "sale missing", undo with a sale | A0, A4 |
| A6 | Deposit on the order, decision on cancellation | A3, A4, AUT-4444; at the register also AUT-4501 |

Until A4, the VIN is not offered on the order page, and the CSV import reports a VIN column as "not supported yet" without writing it. A4 adds both.

Until A6, a customer order has a note field for a deposit that was booked elsewhere, and withdrawing asks to check it. The lines of the sale on the order come with slice B7 of the [sale lines](vehicle-sale-lines.md).

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | Stock order without VIN and price | Saved as draft; no vehicle, no ledger row, stock value unchanged |
| 2 | "Bestellt" without vendor | Refused |
| 3 | Expected date moved from 10 to 24 March | Both dates in the history with user and time |
| 4 | Today 25 March, expected 24 March, not received | In "overdue" with "supplier date" |
| 5 | Promised 1 April, expected 20 April, today 25 March | "At risk", not overdue |
| 6 | Stock order given to a customer for 34,800.00 | Customer order, same number, audit entry |
| 7 | Stock order given to a customer without a price | Refused |
| 8 | Price changed after the signed PDF | Only with a reason; "new signature needed"; old PDF still readable |
| 9 | AT, expected 24,000.00 net, `VAT_SHOWN`, VIN and model year entered | Draft purchase 28,800.00 gross |
| 10 | The same in DE | Draft purchase 28,560.00 gross |
| 11 | `EU_TAX_FREE`, expected 24,000.00 | Draft purchase 24,000.00; receipt needs the supplier's invoice number |
| 12 | VIN entered, no expected price | VIN stored, status `ORDERED`, no purchase, page names "price"; after the price is entered, one draft purchase |
| 13 | Case 9 received for the customer of case 6 | One ledger row 28,800.00, car reserved, draft sale 34,800.00, all three linked |
| 14 | Case 13, creating the sale fails | Purchase and reservation booked; "sale missing"; the button creates one sale |
| 15 | Case 13, salesperson inactive | Draft sale without a salesperson |
| 16 | Receive clicked twice | One purchase, one sale |
| 17 | Case 13, purchase reversed by an admin | Counter entry −28,800.00, reservation ended, sale `CANCELLED`, order `ORDERED` without VIN, customer and price still there |
| 18 | Case 17, sale already invoiced | Refused, nothing changed |
| 19 | Draft purchase of an order deleted, moved or given another VIN on the purchase page | Refused with a link to the order |
| 20 | VIN is in another open order | Refused with link |
| 21 | VIN removed before the receipt | Draft purchase cancelled, order `ORDERED` |
| 22 | Sale draft with trade-in and reservation cancelled | Sale `CANCELLED`, trade-in draft removed, car free |
| 23 | Customer with a deposit of 1,000.00 withdraws | Blocked until paid back or credit is recorded; then a stock order |
| 24 | Deposit 1,000.00, car sold for 34,800.00 | Open amount 33,800.00; deposit counted once |
| 25 | Erasure of a customer with an open order | Refused, the order is named |
| 26 | CSV with 50 known orders, 3 new dates | 3 history rows, 47 unchanged; second run changes nothing |
| 27 | User of another site opens the order | Not found |
| 28 | Order with 200 options is received | All 200 are on the car with their codes; option 201 is refused on the order |
| 29 | Vendor of an order is deleted | Refused |

## Open Source Check

Read on 2026-12-25: repository pages, file lists and licences. Nothing was installed.

| Project | Licence | What fits | Result |
|---|---|---|---|
| [AutoDS](https://github.com/agilasoftph/autods) for ERPNext | MIT | Order to the manufacturer ("Principal Order"), vehicle sales order with variant and delivery date | Small project, bound to ERPNext. Idea only |
| [Vehicle Import](https://github.com/GoldenJustin/vehicle_import) for ERPNext | MIT | Car as "stock vehicle" or "customer order" | Confirms decision 2. Idea only |
| [ERPNext](https://github.com/frappe/erpnext) | GPL-3.0 | Purchase order, serial numbers | Generic goods, other platform |
| [Odoo](https://github.com/odoo/odoo) | LGPL-3.0 | Purchase order | Generic goods; code not read in detail |
| [Dealer AI](https://github.com/clwest/dealer-ai) | MIT | – | No order before the VIN mentioned |

**Result:** no part can be reused. ACP builds the record on its own import, file storage, purchase and sale.

## Open Points for the Tax Adviser

These belong in AUT-4493 and block nothing.

1. Deposit for a car that is not yet delivered: the assumptions of AUT-3338 (tax arises when the money arrives) also apply here.
2. Deposit when a customer withdraws: how the document and the VAT are corrected.

For a lawyer: how long a customer is bound to an order, and what a dealer may keep after a withdrawal. Not checked; ACP states nothing about it.

## Out of Scope

Manufacturer interface, configurator, quotas and allocation, fleet orders as one record, used cars, automatic messages to customers, financing and leasing, legal texts of the order (AUT-3587, AUT-4364), electronic signature.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | A0 AUT-4543, A1 AUT-4544, A2 AUT-4547, A3 AUT-4548, A4 AUT-4554, A5 AUT-4558, A6 AUT-4559 |
| Needs | AUT-4385 (options); AUT-4444, AUT-4501 (deposit); AUT-3338 (deposit invoice) |
| Related | AUT-4417 (payable for the purchase), AUT-4510 (handover list), AUT-4432 (offer), AUT-3587 and AUT-4364 (contract), AUT-4502 (ADR-0016) |
| Tax adviser | AUT-4493 |
