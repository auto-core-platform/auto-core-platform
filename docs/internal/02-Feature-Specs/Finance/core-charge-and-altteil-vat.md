---
title: "Core Charge (Pfand) and Altteil VAT Lines"
date: "2026-12-26"
module: Finance
status: draft
status-note: "implemented in AUT-644 from legal memo 09 (research, not tax advice); tax adviser confirmation open (AUT-4493)"
linear-issue: "https://linear.app/auto-core-platform/issue/AUT-644"
---
# Core charge (Pfand) and Altteil VAT lines (AUT-644)

The rules implement legal memo 09. That memo is research, not legal or tax advice: a tax adviser confirms the
treatment before a business relies on it. Every rule keys off the country of the **legal entity** that issues the
invoice, never the customer's.

## Data

| Where | Field | Meaning |
|---|---|---|
| Workshop line, invoice item | `line_kind` | `STANDARD` (null), `PART_EXCHANGE`, `CORE_CHARGE`, `CORE_REFUND`, `BATTERY_DEPOSIT`, `ALTTEIL_VAT`, `CORE_VALUE_AT` |
| Workshop line, invoice item | `linked_line_id` | the part line a core or deposit line belongs to |
| Workshop line, invoice item | `core_value_net` | taxable value of an old part; its VAT is charged, the value is not |
| Sales order line | `line_kind`, `linked_line_id` | as above; the linked line has no article |
| Sales order line | `core_charge_unit_net`, `core_charge_removed` | core charge per unit fixed when the part is added; true once the old part came back at once |
| Sales order line | `returned_core_quantity`, `deposit_unit_net` | DE: old batteries returned (null = not answered); AT: typed deposit per unit |
| Catalog item | `is_exchange_part`, `core_charge_net`, `is_starter_battery` | what makes a part propose a line |
| Legal entity | `at_core_value_taxation` | AT only, default off |
| Customer | `vat_flat_rate_farmer` | DE § 24 UStG: no automatic Altteil VAT |

## All countries

- Adding an exchange part by any path (catalog, quick entry, package, part request, mechanic request, direct
  receipt, replacement article, position plan) proposes a linked `CORE_CHARGE` line with the VAT rate and tax code of the part line, never
  VAT-free. The user deletes it when the old part is handed over at once. Removing or cancelling the part removes it.
- A purchase replacement that moves a whole job line to another article removes the old article's core lines and
  core value and proposes the core charge of the new one; undoing the replacement brings the old ones back.
- Deposit lines follow the part quantity after line edits, staged returns, requisition releases, replacements and
  their undo, and after restoring the approved extra-work limit.
- A cancelled part (full staged return, requisition release, replacement) marks its linked lines cancelled, so
  estimates, down payments, checkout, invoice checks and the invoice draft all leave them out; reviving the
  part revives them. The line status check therefore allows `CANCELLED` on a `FEE` line that is linked to a part.
- A refund is only a correction document for the original invoice and its `CORE_CHARGE` line: negative, at the
  original rate, at most the open charged amount, titled "Rechnungskorrektur – Altteilrückgabe". A core returned
  without such a link does not reduce VAT.
- A margin-scheme invoice carries no core, deposit or Altteil VAT line (`MARGIN_SCHEME_CORE_LINE`).

## Austria

- No `ALTTEIL_VAT` line and no flat 10 % value.
- With `at_core_value_taxation` on, a user may add a taxable "Wert Altteil (Tausch)" line. The amount is typed in;
  no percentage is pre-filled.
- A battery deposit is voluntary (amount typed in). No BattDG wording.

## Germany

- Each exchange part at 19 % gets an `ALTTEIL_VAT` line when the invoice draft is built (UStAE 10.5 Abs. 3): the
  value is 10 % of the net list price before any rebate (material only), or the actual value entered on the line.
  A goodwill split works out the value once and divides it by the customer share, so a split part line prints the
  value without the percentage. It prints "zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR X (10 % von EUR Y)". The net total does not
  change; only the tax is added to the gross total. The tax is stored separately (`core_tax` per rate).
- Flat-rate farmers: no automatic line, the line editor shows "manuell mit Steuerberater klären".
- A starter battery offers a EUR 7.50 gross deposit (6.30 net, 19 %) on its line. It is billed only when the user
  adds it because no old battery came back. A battery that stays at the workshop, or is handed over inside a
  vehicle, gets none.

## Sales orders and counter sales (AUT-4908)

Same rules, texts and amounts, taken from `invoices/core-lines.ts`. The part line holds the answers; the server
derives the linked lines after every change, and a client cannot write them. They follow the part in quantity,
removal, partial delivery, delivery return and replacement by another article. A linked line is not picked,
reserved, ordered or discounted and counts no cost.

- The core charge is proposed when the part is added; **Altteil sofort zurück** removes it.
- DE battery: the line asks **Alte Batterie zurück?**. No adds the deposit for each battery without an old one,
  Yes (with the number when more than one is sold) leaves those out. Without an answer no invoice draft, checkout,
  finalization or handover is possible (`SALES_BATTERY_ANSWER_MISSING`).
- AT battery: no question; a deposit can be typed on the line.
- DE `ALTTEIL_VAT` lines are added with the invoice draft. Checkout and down payments include that VAT already;
  the order, quote, confirmation and credit limit check do not.
- DE orders with an exchange part at 19 % (payer not a flat-rate farmer) are not offered for handover on a
  delivery note, because the collective invoice adds no `ALTTEIL_VAT` line.
- An old part brought back after invoicing is refunded with the correction document above. Credit notes do not
  pick up linked lines by themselves.
- In the invoice draft the linked lines are read-only. Every save derives them anew from the draft part (quantity,
  price, VAT rate), the draft's customer and the answer on the order line the part was billed from
  (`InvoiceItem.sales_order_item_id`); nothing is carried over from the last save. A part with another article
  gets the answer of an order line of that article, else none. To change the answer, the draft is discarded and the
  order line edited.
- A collective invoice with an exchange part at 19 % is refused (`COLLECTIVE_INVOICE_ALTTEIL_VAT`) when the payer
  stopped being a flat-rate farmer after the handover.
- Lines typed directly into an invoice draft and free invoices get no question and no core charge.
- Billing the Altteil VAT on a sale without fitting is an assumption the tax adviser has to confirm (AUT-4493).

## Accounting export

Mapping categories `core_charge`, `core_refund` and (DE) `altteil_vat` are required for export readiness once the
tenant has exchange parts, starter batteries or core lines. The settings page always offers them, at every rate of
the country, because a core charge can be put on any part line. Invoices without these lines export as before.

## Not covered

- Vehicle sales create no core lines.
- Estimates show the core charge lines but not the German Altteil VAT, which is added with the invoice draft.
- Open-order import creates no core lines.

## E-invoice

The `ALTTEIL_VAT` line is written as two lines: the value of the old part at 19 % and the same amount negative
without tax (category `Z`). The net total stays and only the VAT remains. Tax adviser confirmation is open.

## Tax-free cases (AUT-3330)

- Intra-community supply, reverse charge, export and third-country service bill every line at 0 %. The draft keeps
  its `ALTTEIL_VAT` line, but preview, snapshot and issued invoice leave it out, because its text states 19 % German
  VAT on the old part. Switching back to the domestic case bills it again.
- A deposit is booked to the account of the tax case. No separate refund account is frozen, so the Altteil return
  correction uses the same account and tax code as the charge, and no `core_refund` mapping at 0 % is needed.
