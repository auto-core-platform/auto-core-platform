---
title: "Lines on a Vehicle Sale (Accessories, Fees, NoVA, Discount)"
date: "2026-12-25"
module: Vehicle
status: accepted
status-note: "accepted for the Product Owner by Claude, 2026-12-25; tax points open (AUT-4493); not implemented"
linear-project: ""
linear-milestone: ""
tags: [feature-spec, vehicle, sales, finance, tax]
---

# Lines on a Vehicle Sale (Accessories, Fees, NoVA, Discount)

## Summary

A vehicle sale has one price today. In practice a customer buys a car, a towbar with fitting, the transfer and the registration, and gets a discount. This spec adds lines to the sale. On a sale with normal VAT each line has its own VAT rule. On a margin sale the car and its transfer are taxed under the margin scheme; the other extras go with normal VAT on a second invoice that is issued in the same step. Accessories use the parts store and the workshop, so their cost counts in the profit of the car.

Related: [stock trading](vehicle-stock-trading.md), [vehicle order](vehicle-order.md), [NoVA calculator](nova-calculator.md), [manufacturer support](manufacturer-sales-support.md).

## User Stories

- As a salesperson, I put car, accessories, fees and discount on one sale and see the total.
- As a workshop, I get an internal order for the accessories that must be fitted.
- As accounting, I get each line on the right account with the right VAT.
- As an owner, I see the real profit of the car including the accessories.

## Decisions

Decided by Claude for the Product Owner, 2026-12-25. Decision 2 changed on 2026-12-26.

1. Line types: vehicle (exactly one), accessory, fitting labour, transfer, registration fee, NoVA (Austria), discount, other.
2. Each line has its own VAT rule. On a margin sale the car and its transfer belong to the margin. Every other extra keeps its own VAT rule and goes to the [extras invoice](#extras-invoice-of-a-margin-sale).
3. An accessory reserves stock; fitting creates an internal order. Both costs count in the profit of the car.
4. The same lines are used in offer, order, contract, invoice, credit note, accounting export and e-invoice.
5. Existing sales stay valid. A sale with one price is one vehicle line.
6. The NoVA line takes the result of the calculator or a typed amount. It is never computed silently.

**Why two invoices.** `Invoice.tax_mode` is set per document. A margin invoice shows no VAT, freezes one margin VAT, and the export accepts one vehicle line plus a trade-in (`accounting-export-margin.ts`). A second invoice leaves all of this unchanged.

**Why the extras are not in the car price (changed 2026-12-26).** The first version put them there.

- The margin scheme taxes the difference between sales and purchase price of the item that was bought without VAT: [§ 25a (1) and (3) UStG](https://www.gesetze-im-internet.de/ustg_1980/__25a.html) (DE), [§ 24 (4) UStG 1994](https://www.jusline.at/gesetz/ustg/paragraf/24) (AT). A towbar from the parts store is not that item.
- **Transfer stays with the car.** The sales price includes incidental expenses such as commission, packaging, transport and insurance that the dealer charges to the customer: [Directive 2006/112/EC, Article 312 (1)](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:02006L0112-20250101).
- Existing dealer systems allow the margin scheme only for the car itself and invoice accessories with normal VAT. This is practice, not proof.
- With a profit on the car both ways give the same VAT (case 5). With a car sold below its purchase price the first version could show too little VAT (case 27). The new way avoids this; the tax adviser confirms it.

What the car already had when the dealer bought it is part of the car. Work that the dealer does without charging it is cost, not a line.

## VAT Rules of a Line

| Rule | Meaning | Allowed for |
|---|---|---|
| `STANDARD` | VAT rate of the country: AT 20 %, DE 19 % | Standard sale: all types except NoVA. Margin sale: extras except transfer |
| `IN_VEHICLE_PRICE` | Part of the price of a margin car; no own VAT, printed as text without an amount | Margin sale: transfer only |
| `MARGIN_SCHEME` | Margin scheme; the VAT is frozen for the whole invoice as today, `tax_rate` stays empty | Margin sale, vehicle line only |
| `PASS_THROUGH` | Money paid in the customer's name; no VAT | Registration fee, other |
| `NOVA` | Tax line without VAT | Standard sale, NoVA only |

| Type | Default on a standard sale | Default on a margin sale |
|---|---|---|
| Vehicle | `STANDARD` | `MARGIN_SCHEME` (fixed) |
| Accessory, fitting, other | `STANDARD` | `STANDARD`, on the extras invoice |
| Transfer | `STANDARD` | `IN_VEHICLE_PRICE` (fixed) |
| Registration fee | `STANDARD` | `STANDARD`, on the extras invoice |
| NoVA | `NOVA` | Not offered |
| Discount | Rule of its target line | Rule of its target line |

- Every `PASS_THROUGH` needs a confirmation. It is in the audit log.
- **Registration fee.** `PASS_THROUGH` is right only if the dealer collects and pays the amount in the name and for the account of the customer: [§ 10 (1) sentence 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__10.html) (DE), [§ 4 (3) UStG 1994](https://www.ris.bka.gv.at/GeltendeFassung.wxe?Abfrage=Bundesnormen&Gesetzesnummer=10004873) (AT, seen only as a search excerpt of an older version). The user confirms this and enters the receipt number of the authority. The dealer's own service or a flat price is `STANDARD`. A mixed amount needs two lines.
- **Seller waives the margin scheme:** the vehicle line and the transfer become `STANDARD`. Everything is then on one invoice. The page shows the new VAT before saving.
- **Waiver taken back:** the vehicle line becomes `MARGIN_SCHEME` and the transfer `IN_VEHICLE_PRICE` after the same preview, and the other extras go to the extras invoice again. A NoVA line must be removed first. Until slice B2 it is refused while the sale has more than the vehicle line.

**Assumption (AUT-4493):** an accessory, fitting or registration service sold together with a margin car is its own supply with normal VAT. The law texts read do not decide this case. That later costs never reduce the margin is already decided ([UStAE 25a.1 (8)](https://www.steuerschroeder.de/steuergesetze/ustae/25a.1), AUT-3568).

## Data Model

New table `vehicle_sale_lines` with tenant and site:

| Field | Rule |
|---|---|
| `vehicle_sale_id` or `vehicle_order_id` | Exactly one is set |
| `line_type`, `position`, `description` | One `VEHICLE` line per document |
| `quantity`, `unit_price_gross`, `total_gross` | Gross, as `sale_price` today. A discount is entered as a positive amount and counts as minus |
| `tax_rule`, `tax_rate` | See above |
| `discount_target_line_id` | Discount only; default is the vehicle line. The target must be a `STANDARD`, `MARGIN_SCHEME` or `IN_VEHICLE_PRICE` line, never another discount |
| `catalog_item_id` | Accessory from the parts store |
| `workshop_task_line_item_id` | Link to the internal order |
| `pass_through_reference`, `tax_confirmed_by`, `tax_confirmed_at` | Receipt number and confirmation |
| `nova_source`, `nova_input`, `nova_tariff_version`, `nova_warnings`, `nova_state` | NoVA only |
| `source_line_id` | Line of the vehicle order it was copied from |

**`sale_price` stays and keeps its meaning:** the full price of the supply that is taxed with the car. The server calculates it:

- Margin sale: vehicle and transfer − their discounts. The other extras are not in it.
- Standard sale: all `STANDARD` lines − discounts. A discount line itself is not one of these lines.

Pass-through money and NoVA cannot be the target of a discount, because the discount would then lower the taxed price of the car. The server refuses it. A line that has a discount cannot become `PASS_THROUGH` until the discount is removed. Deleting a line also deletes its discounts; the page says so before.

Margin VAT, trade-in limit and ledger therefore work as before. On a margin sale the trade-in value is at most the car price, also when there are extras. A new field `total_gross` holds the sum of all lines and is what offer and contract show.

**Writing the price.** Today the web app sends `sale_price` with every automatic save. New rules:

- With only the vehicle line, `sale_price` in create or patch sets that line.
- With further lines, a patch that contains `sale_price` is refused (409). Prices then change only through the lines.
- Every change of a line calculates `sale_price` and `total_gross` again in the same transaction, under the row lock of the sale, and checks the trade-in limit again.
- The web app stops sending `sale_price` for such sales in the same slice. An old browser tab gets the message to reload.

**Existing sales** get no new rows. A sale without lines is read as one vehicle line with `sale_price`. A draft gets its row with the next save. Issued invoices, snapshots and contracts are never changed.

**Amounts that are not revenue.** `invoice_items` gets a marker (`NOVA`, `PASS_THROUGH` or empty). Invoices and credit notes get `non_revenue_total`, frozen when they are issued. Reports need it because they add up stored totals in the database.

## Totals and Invoice

- On a standard invoice, also on the extras invoice, every line is an invoice item. A discount uses the existing line discount of its target and is printed below it. There is no negative line, so partial credits keep working.
- `line_discount_value` is **net**. A gross discount is converted per target line, rounded half up: 500.00 at 19 % is 420.17.
- **The agreed gross total always wins.** The existing rounding amount is calculated from the net discount. That is not enough: 340.00 at 19 % becomes 285.71 net, which is 339.99 gross, and the invoice would be 0.01 too high. The rounding must therefore use the agreed gross discount. Slice B1 changes this for lines that have one; other invoices stay as they are. For this, `invoice_items` gets the optional field `line_discount_gross`. It is written only for a gross discount from a vehicle sale and is passed to both places that calculate the rounding: the invoice totals and the snapshot. A test proves that both give the same total.
- VAT is calculated per rate on the document, as on other invoices. `PASS_THROUGH` and `NOVA` are in the total but in no VAT base.
- The amount due is `total_gross` less trade-in and deposit. Today it is calculated from `sale_price`. A trade-in is accepted on standard and margin sales and only lowers the open amount. It is refused only where the buyer needs a structured e-invoice; see [stock trading](vehicle-stock-trading.md#trade-in-on-the-sale-invoice-phase-b-aut-443).
- A discount cannot be higher than its target line. The limit per role comes with AUT-4504.

**Profit** = net `STANDARD` lines, plus on a margin sale the car price less margin VAT, minus the cost of the car. `PASS_THROUGH` and `NOVA` are never proceeds.

**Reports.** `Invoice.total_net` contains NoVA and pass-through money. All of these must leave it out, for invoices, credit notes and reversed credit notes:

- revenue report (`finance-revenue-report.aggregate.ts`): net, gross, source, revenue group and document list;
- dashboard (`dashboard-revenue.service.ts`) and weekly report, which use the same calculation;
- margin report: rows, totals, average, sellers and CSV.

Slice B2 does two things for margin sales:

- **Revenue report and dashboard:** the extras invoice counts as revenue of vehicle sales, not as "other".
- **Margin report:** the cost of the car already contains the accessories. So the row of the sale adds the net extras, less their credit notes and without money that is not revenue. The margin VAT comes from the car invoice only.

Slice B3 leaves out pass-through money, slice B4 NoVA.

## NoVA Line

Austria only, and only on a standard sale. A German site does not offer the type.

- "Aus Rechner übernehmen" opens the calculator with the data of the car. The proposed tax base is the net price of vehicle and accessories after discounts, because the tax base includes special equipment and accessories delivered with the car ([BMF](https://www.bmf.gv.at/themen/steuern/kraftfahrzeuge/normverbrauchsabgabe-uebersicht/fahrzeugerwerb-im-inland.html), [USP](https://www.usp.gv.at/themen/steuern-finanzen/weitere-steuern-und-abgaben/normverbrauchsabgabe-nova/fahrzeuglieferung-im-inland.html)). The user sees and can change it. Fitting and transfer are not in the proposal. Both choices are assumptions until the tax adviser answers (AUT-4493).
- The line stores input, tariff version, warnings and result. Warnings of the calculator stay visible.
- "Von Hand" needs an amount and a source.
- If a line in the tax base, the tax date or the CO₂ value changes, the line gets the state "check". The amount does **not** change. The invoice cannot be issued until the user takes a new result or confirms the old one.
- **NoVA status of the car (AUT-4568).** The status (`UNKNOWN`, `NOT_PAID`, `PAID`, `EXEMPT`) and its history (`vehicle_nova_entries`) exist. The invoice part is built with the NoVA line in slice B4 (AUT-4555): issuing an invoice with a NoVA line appends `PAID` with the line's amount (source `OWN_SALE`); a full credit note appends a counter entry with the status from before; a NoVA line on a car with `PAID` warns with day and amount and needs a confirmation with a reason (no hard stop).
- A car without a NoVA line only gets a hint when it is new. An electric car has a NoVA of 0; a line with 0.00 is allowed.
- **Not in the VAT base.** The Court of Justice of the EU decided on 22 December 2010 (C-433/09, Commission v Austria) that Austria must not include the NoVA in the VAT base. The ministry followed with BMF-010219/0001-VI/4/2011 of 10 January 2011. Both were seen only as search excerpts, not in full. [§ 5 (3) NoVAG](https://www.ris.bka.gv.at/eli/bgbl/1991/695/P5/NOR40273768) only says that NoVA is not part of its **own** tax base.
- The dealer collects the NoVA and pays it to the tax office. ACP files nothing.

## Accessories and Fitting

Parts reservations need a line of a workshop order (`PartsReservation.workshop_task_line_item_id`). The internal order `STOCK_PREP` already books parts and labour at cost to the car. This spec uses it and adds no second way. Today it accepts only used cars (`validateStockPrepVehicle`). Slice B5 also allows new and demo cars.

1. The salesperson picks an accessory. The page shows free stock and the sales price.
2. "Internen Auftrag anlegen" creates one internal order for the car with all accessories and fitting lines. The parts are reserved there. A part without fitting, for example mats, is a line without labour.
3. When the order is completed, the cost goes to the car as `WORKSHOP_COST`, as today.
4. Missing parts are ordered with the normal parts flow.

- **An open internal order blocks the invoice**, as today. The sale draft must stay editable meanwhile; today saving the buyer is refused while the car is in preparation. Slice B5 changes this.
- If the car already has an open internal order, the lines are added to it.
- **On a vehicle order** the car is not there, so no internal order and no reservation is possible. The line says "will be reserved on arrival" and shows the free stock. On receipt ACP offers to create the internal order. Parts can be ordered before.
- Removing a line does not change the internal order by itself. ACP asks: remove the part there, or keep it on the car at its cost.
- A `STOCK_PREP` order cannot be cancelled today. A wrong one is emptied and completed.
- If the sale draft is cancelled (slice A0 of the [vehicle order](vehicle-order.md)), the same question comes. Fitted parts stay on the car and in its cost.
- A free-text accessory has no stock and no cost. The user can book the cost on the car by hand.
- Work after the invoice is a normal workshop order.

## Where the Lines Appear

| Document | Behaviour |
|---|---|
| Offer (AUT-4432) | All lines and the total. NoVA in state "check" is marked "not final" |
| Vehicle order | The same lines. On receipt they are copied to the sale with a link |
| Contract (AUT-3587, AUT-4364) | From slice B6: all lines, total, trade-in, deposit, rest. On a margin sale the car without VAT and with the legal note, the extras with their VAT. Until then see below |
| Invoice | Standard: all lines. Margin: car invoice and extras invoice |
| Credit note | Existing rules, per line |
| Accounting export | See below |
| E-invoice | See below |

**Contract before slice B6.** The contract prints only `sale_price`. ACP refuses to create it when `total_gross` differs from `sale_price`, that is with a NoVA or pass-through line or with an extras invoice on a margin sale, and says why. With extras on a standard sale, or a transfer on a margin sale, the price is right, but these lines are not listed; the page says so.

**Accounting export.** Each line type gets an account through the revenue groups. New settings without a default: group for standard vehicle sales, accessories, transfer; account for pass-through money; account for NoVA. The last two are not revenue. Today the Austrian formats refuse a line with 0 % VAT (`UNSUPPORTED_EXPORT_TAX_MODE`). NoVA and pass-through need their own posting without a tax code, not a "0 % sale". A missing account is reported by the readiness check with its name. The margin invoice is exported as today; the extras invoice like every standard invoice.

**E-invoice.** EN 16931 does not allow the VAT category "not subject to VAT" together with other categories in one invoice ([BR-O-11](https://docs.peppol.eu/tdd/sk/tdd-sk/trn-tdd/businessrule/BR-O-11/)). A standard sale with a pass-through line would break this rule. Until slice B8, a sale that must be a structured invoice refuses pass-through and NoVA lines with a clear message. A margin invoice stays blocked there, as today. The whole margin sale is then refused, also its extras.

## Screens

- The sale page gets a table "Positionen" below the car. The price field stays as the first row. A simple sale needs no extra click.
- "+ Position" offers the types. The VAT rule is shown as text, for example "20 % USt., eigene Rechnung".
- At the bottom: total, VAT, trade-in, deposit, rest. Users with cost rights also see cost and profit.

## Roles

| Action | Roles |
|---|---|
| Change lines, take over NoVA, create the internal order | Owner, admin, sales |
| Read | As the sale today: also accounting and the demo user |
| See cost and profit | `vehicle_stock.cost.read` only |
| Change accounts | As the accounting settings today |

## Edge Cases

- **Second vehicle line, or none:** refused.
- **Two users edit:** the confirm step compares the lines as it compares the price today. A difference stops the invoice.
- **Car sold below purchase price:** margin VAT 0.00. The extras keep their own VAT.
- **VAT rate differs from the site's rate:** not supported.
- **Reversed sale, car sold again:** the new sale starts with the vehicle line only. Fitted parts are already in the cost.
- **Discount on several lines:** one discount line per target.

## Slices

| Slice | Content | Needs |
|---|---|---|
| B1 | Table, editor, price rules, standard sale with vehicle, accessory (free text), labour, transfer, discount, other; invoice, credit note, export; contract check | – |
| B2 | Margin sale: extras invoice in the same step; take-back and credit; waiver in both directions | B1 |
| B3 | Pass-through and registration fee with own account; left out of all revenue reports | B1; on margin sales also B2 |
| B4 | NoVA line with calculator, "check" state, own account; left out of all revenue reports | B3 |
| B5 | Accessory from the parts store, reservation, internal order also for new and demo cars, cost | B1, A0 of the [vehicle order](vehicle-order.md) |
| B6 | Lines in offer and contract | B1, B2, AUT-4432, AUT-3587, AUT-4364 |
| B7 | Lines on the vehicle order, copy on receipt | B1, A5 of the vehicle order |
| B8 | E-invoice mapping | B4, AUT-4293 |

Until its slice is done, a line type is not offered. A sale with one price works at every point. The registration fee comes with B3 on both kinds of sale.

## Extras Invoice of a Margin Sale

Slice B2. The salesperson issues once; ACP creates two invoices in **one** transaction. If one fails, none is issued.

| | Car invoice | Extras invoice |
|---|---|---|
| Content | Vehicle, transfer (as text), their discounts | All other lines and their discounts |
| Tax mode | Margin scheme, legal note, no VAT shown | Standard, VAT per line |
| Link | `vehicle_sale_id` as today | New optional field `extras_vehicle_sale_id`, unique per sale among invoices with an empty `fully_credited_at` |
| Vehicle | As today | `vehicle_id` is set too, so it appears in the history of the car |
| Trade-in, reservation deposit | Yes | No |

- Both have their own number from the same series, the same customer and date of supply. Each names the number of the other one. For this, both numbers are assigned first, car then extras, in the same transaction; then both snapshots are built.
- `fully_credited_at` is written only for workshop orders today. Slice B2 sets it on an extras invoice that is credited in full, and clears it when that credit note is reversed. The reversal is refused if a new extras invoice exists.
- A sale with only the car, or the car and its transfer, creates only the car invoice. If all extras together are 0.00, there is no extras invoice either; they are printed as text on the car invoice. An extras invoice with only pass-through lines is allowed.
- Limits that depend on the amount of an invoice, such as the UID of a business customer in Austria, are checked per invoice.
- A free-text extra uses the revenue group of its line type.
- **Buyer who needs a structured e-invoice:** the margin invoice is refused, as today, and so is the whole step. No extras invoice is created.
- **Preview** shows both documents, the total, and one amount to pay.
- **Payment** is recorded per invoice, as today. The page offers both together. A deposit that is higher than the car invoice leaves a customer credit; ACP offers it for the extras invoice.
- **Take-back of the sale:** as today it needs the full credit note of the car invoice, and depends only on that one. When the car invoice is credited in full, the same dialog offers a credit note for the extras. The user can untick lines the customer keeps. The credit note of the extras can be reversed later, independent of the car.
- **Only an extra comes back:** normal partial credit note of the extras invoice. The car invoice does not change.
- **Correct and issue again:** the extras invoice can be credited in full and issued again with slice B2. For the car invoice this needs AUT-4484, which must also change the unique key on `vehicle_sale_id`.
- `vehicle_sale_id` keeps its meaning: the invoice of the car. These places know only this field and must also accept `extras_vehicle_sale_id`: source check when the snapshot is stored, ownership and row lock, comparison of the stored context, revenue source in report and dashboard, profit in the preview and on the sale page, invoice links on the sale and on credit notes. Customer erasure and MCP read invoices by customer; a test proves that they see both.
- The delivery list and the handover of a sold car (AUT-4510) show the open amount of both invoices.
- Not on a margin sale: a NoVA line. It stays refused with a message until the tax point is answered.

## Acceptance Cases

| # | Case | Expected |
|---|---|---|
| 1 | Existing invoiced sale 15,000.00 | Shown as one vehicle line; invoice and snapshot unchanged |
| 2 | DE new car 30,000.00, accessory 595.00, fitting 119.00, discount 500.00 | Discount 420.17 net. Total 30,214.00; net 25,389.91; VAT 4,824.08; rounding 0.01; one invoice |
| 3 | Case 2, accessory credited | Credit note 595.00 with 95.00 VAT; rest unchanged |
| 4 | DE car 30,000.00, discount 340.00 | Total 29,660.00, not 29,660.01; net 24,924.37; VAT 4,735.63; rounding 0.00 |
| 5 | AT margin car, purchase 10,000.00, car 14,400.00, towbar 600.00 | Two invoices in one step: car 14,400.00 without VAT, margin VAT 733.33; extras 600.00 with 100.00 VAT. Total 15,000.00 |
| 6 | Case 5, cost of part 300.00 and labour 100.00 | Margin VAT still 733.33; profit 3,766.67 |
| 7 | Case 5 with discount 500.00 on the car | Car invoice 13,900.00, margin VAT 650.00; extras invoice unchanged |
| 8 | Case 5 with a NoVA line | Not offered; the API refuses it with a message |
| 9 | Case 5, margin scheme waived | One invoice 15,000.00 with 2,500.00 VAT |
| 10 | Case 9, waiver taken back | Preview, then as case 5 again. With a NoVA line: refused until it is removed |
| 11 | Sale with two lines, an old tab saves with `sale_price` | 409, nothing changed |
| 12 | Sale with one line, patch with `sale_price` 14,000.00 | Vehicle line and `sale_price` 14,000.00 |
| 13 | Trade-in 5,000.00 and a line change that brings `sale_price` to 4,900.00 | Refused |
| 14 | AT new car 30,000.00 (25,000.00 net), accessory 1,200.00 (1,000.00 net), fitting 240.00, 120 g/km WLTP, tax date in 2026 | Proposed NoVA base 26,000.00; rate 6 %; NoVA 1,210.00. Invoice 32,650.00 with VAT 5,240.00 |
| 15 | Case 14, accessory removed afterwards | NoVA stays 1,210.00 with "check"; invoice blocked; new result 1,150.00 only after the click |
| 16 | Case 14 in revenue report, dashboard, weekly and margin report | Net 26,200.00, where shown VAT 5,240.00 and gross 31,440.00; after a full credit note 0.00 |
| 17 | Case 14, contract before slice B6 | Refused, NoVA is named as the reason |
| 18 | Case 14 for a buyer who needs a structured invoice, before slice B8 | NoVA line refused with a message |
| 19 | NoVA line at a German site | Not offered; the API refuses it |
| 20 | Registration fee 30.00 as pass-through without receipt number | Refused |
| 21 | Accessory with 2 pieces free, 1 used, internal order for a new car | 1 reserved; free stock 1 |
| 22 | Internal order open | Lines and price can be edited; invoice refused |
| 23 | Accessory on a vehicle order | No reservation; on receipt ACP offers the internal order |
| 24 | NoVA account missing | Readiness check names the setting; nothing is exported as 0 % revenue |
| 25 | Discount with a NoVA or pass-through line as target | Refused |
| 26 | Line with a discount is changed to `PASS_THROUGH` | Refused until the discount is removed |
| 27 | AT margin car bought for 10,000.00, sold for 9,500.00, towbar 600.00 | Margin VAT 0.00; extras invoice with 100.00 VAT |
| 28 | Case 5, the extras invoice cannot be issued | No invoice at all, no number used |
| 29 | Case 5, two users issue at the same time | One pair of invoices |
| 30 | Case 5, only the towbar is credited | Credit note 600.00 with 100.00 VAT; car invoice and margin VAT unchanged |
| 31 | Case 5, sale taken back, customer keeps the towbar | Credit note for the car; extras invoice stays |
| 32 | Case 5, car paid, extras open | Sale shows 600.00 open |
| 33 | Case 5 with registration fee 30.00 as pass-through, after slice B3 | Extras invoice 630.00 with 100.00 VAT; not revenue: 30.00 |
| 34 | Case 5 in the revenue report and dashboard | Car as today, extras 500.00 net, both under vehicle sales; nothing counted twice |
| 35 | Case 5 with transfer 120.00 | Car invoice 14,520.00, transfer as text, margin VAT 753.33; extras invoice 600.00 |
| 36 | Case 6 in the margin report | Profit 3,766.67, the same as on the sale; after credit of the towbar 3,266.67 |
| 37 | Case 5, deposit 14,900.00 received before | Car invoice paid, 500.00 customer credit offered for the extras invoice, 100.00 open |
| 38 | Case 5, towbar given away for 0.00 | One invoice, towbar as text |
| 39 | Extras invoice credited in full, new one issued, then the first credit note reversed | New invoice allowed; reversal refused |

## Open Source Check

Read on 2026-12-25: repository pages, file lists and licences. Nothing was installed.

| Project | Licence | What fits | Result |
|---|---|---|---|
| [AutoDS](https://github.com/agilasoftph/autods) for ERPNext | MIT | Vehicle sales order with accessory rows and installation cost | Confirms the line idea. Margin scheme or NoVA not seen in the files read |
| [ERPNext](https://github.com/frappe/erpnext) | GPL-3.0 | Generic lines, stock reservation | Other platform; ACP has both |
| [Odoo](https://github.com/odoo/odoo), [OCA sale-workflow](https://github.com/OCA/sale-workflow) | LGPL-3.0, AGPL-3.0 | Generic order lines | Not read in detail; no vehicle tax logic expected |
| [Dealer AI](https://github.com/clwest/dealer-ai) | MIT | Fees and trade-in in a deal calculation | US rules, no lines described |

**Result:** build on ACP's own invoice, internal order and NoVA calculator.

## Open Points for the Tax Adviser

These belong in AUT-4493 and block nothing.

1. Extra delivered with a margin car: ACP treats it as its own supply with normal VAT on a second invoice. Is this right, also when it is fitted? The transfer stays in the car price (Article 312 of the VAT directive). Does the dealer's own registration service belong there too?
2. Registration fee: when is it pass-through money, and which proof is needed?
3. NoVA on the invoice: is a line outside the VAT base right, as C-433/09 says? Do accessories, fitting and transfer belong to the base of the NoVA? ACP proposes accessories as part of it, but not fitting and transfer. The calculator spec cites § 5 (3) NoVAG for "not in the VAT base", but the paragraph does not say this.
4. A margin car on which NoVA is due: how is it shown? Version 1 has no NoVA line there.
5. NoVA when a sale is taken back.
6. VAT category for NoVA and pass-through money in an e-invoice.
7. May car and extras of a margin sale also be on one invoice?

## Out of Scope

Car and extras of a margin sale on one invoice, several cars on one sale, financing and insurance products, warranty products of third parties, packages with their own price logic, sales to other EU countries, NoVA filing, automatic prices for fitting.

## Linear Tracking

| Field | Value |
|---|---|
| Issues | B1 AUT-4545, B2 AUT-4549, B3 AUT-4550, B4 AUT-4555, B5 AUT-4551, B6 AUT-4552, B7 AUT-4562, B8 AUT-4560 |
| Needs | A0 and A5 of the vehicle order; AUT-4432, AUT-3587, AUT-4364 (documents); AUT-4293 (e-invoice) |
| Related | AUT-3583 (trade-in as offset), AUT-4444 (deposit), AUT-4504 (discount limit), AUT-4445 (date of supply), AUT-3579 (tax scheme) |
| Tax adviser | AUT-4493 |
