# Dealer Cutover Runbook

How a dealership moves from an old dealer system to ACP. Strategy: [ADR-0031](../01-ADR/2026-10-19-incadea-migration-hard-cutover.md) with its amendment of 2026-12-24. Valid for every old system, for Austria and Germany.

**Status: draft (AUT-634).** The steps for open processes follow the accepted ADR-0031 amendment. The steps for Germany follow ADR-0057, which was accepted before the review by a tax adviser. Not yet used for a real switch. Copy this file for each project and keep the filled copy, names and numbers **outside** this public repository.

## Rules

1. One system writes at a time. No parallel run.
2. **Before go-live:** a failed gate means staying on the old system.
3. **After go-live:** fix forward. No return to the old system as writer.
4. No real data in ACP, not even for a rehearsal, before the data processing agreement (Art. 28 GDPR) is signed.
5. Every step has one owner, a date and a signature.

## Roles

| Role | Decides |
|---|---|
| Business lead (dealership) | Go or no-go |
| Migration lead | Extract, import, reconciliation |
| Accounting (dealership) | Totals, open items, period |
| Tax adviser | Register, archive, export |
| Site lead, one per site | Open processes, training, first day |

## 1. Preparation (before the first rehearsal)

| Step | Owner | Date | Done |
|---|---|---|---|
| Processing agreement signed, privacy notice names ACP as processor | | | ☐ |
| Source companies listed; each maps to exactly one ACP legal entity | | | ☐ |
| Sites chosen (default: all sites) and mapped | | | ☐ |
| Data scope and age limits agreed | | | ☐ |
| Required interfaces checked in the [interface register](../02-Feature-Specs/Platform/interface-register.md) | | | ☐ |
| Register path decided per legal entity (section 6); Germany: written answer of the tax adviser is there, or the dealership and the Product Owner have recorded in writing that they start without it | | | ☐ |
| Where ACP is the register: the slices needed before the first cutover are finished ([cash register spec](../02-Feature-Specs/Finance/german-cash-register.md), "Slices"; Germany 1–7; Austria 1, the shared part of 3, 4, 5, 7 and AT 1–3) | | | ☐ |
| Way back for ACP after a no-go decided with engineering and tried in a rehearsal (section 5, No-go) | | | ☐ |
| Import of open workshop orders exists and is part of the rehearsal (AUT-631) | | | ☐ |
| Way for old invoices after the switch agreed with accounting and tax adviser (section 8) | | | ☐ |
| Germany: process documentation for ACP written (GoBD); for the register, from the [template](../../verfahrensdokumentation-kasse-vorlage.md) (German), which does not replace a review by a tax adviser | | | ☐ |
| Paper forms ready for order, parts issue and receipt if ACP or the network fails | | | ☐ |
| Accounting export tested with the accountant | | | ☐ |
| Archive owner and archive format agreed with the tax adviser (section 7) | | | ☐ |
| Outgoing mail, push and webhooks are off in the rehearsal tenant | | | ☐ |

## 2. Rehearsals (one or two)

Suggested: about six and three weeks before the switch.

1. Extract, validate files and manifest, dry run, apply in the order of ADR-0031 section 4. Opening stock of cars follows parts stock. The [part history](../02-Feature-Specs/Platform/legacy-import.md#part-history-before-acp-aut-4904) (last issue and receipt, quantities per month) comes after parts and opening stock: the opening date sets the cutover of the site, and later values are refused. It changes no stock, so it may also run after go-live, while the extract of the old system still exists. Allow more than an hour for 100,000 month rows; this is an estimate, so measure it in the rehearsal.
2. Fill the reconciliation sheet (section 3).
3. Run the sample check: at least 20 parts per site, chosen by sales, compare sales price, cost and quantity. Include parts whose price differs between sites.
4. Let staff of each role work through one normal day.
5. Import the same files again: nothing may change.
6. Measure the time from the freeze to the end of the check. It must fit into the planned window with reserve.
7. Count live open purchase orders, parts sales orders, workshop orders, quotes and appointments (see "Which open documents are live" in section 4). Decide retyping or import (ADR-0031 amendment B).

A blocking difference needs a correction and another rehearsal.

## 3. Reconciliation Sheet

One line per area. The switch is only possible when every difference is zero or explained and signed.

| Area | Old system | ACP | Difference | Explanation | Prepared by | Checked by |
|---|---|---|---|---|---|---|
| Customers, vehicles, vendors (count) | | | | | | |
| Parts (count) | | | | | | |
| Parts stock per site (quantity, value) | | | | | | |
| Cars in stock by kind and tax basis (count, **net book value**) | | | | | | |
| Cars without a purchase price (count), each one physically checked | | | | | | |
| Open workshop orders (count, net) | | | | | | |
| Tyre sets (count) | | | | | | |
| History per year (count, net, VAT, gross) | | | | | | |
| Open items, customers (total, compared with accounting) | | | | | | |
| Rows left out, by reason | | | | | | |

## 4. Open Processes

| Process | What to do | Start | Owner | Done |
|---|---|---|---|---|
| New appointments after the switch | Book in ACP from the set day on (see below) | 2–4 weeks before | | ☐ |
| Appointments booked earlier | Name the real source per site: the old dealer system, a separate planner or paper. Retype from there, second person checks | Last week | | ☐ |
| Open purchase orders | Receive deliveries, close dead orders in the old system, list the live rest | 2 weeks before | | ☐ |
| Purchase orders received but not invoiced | List with vendor, delivery note and value. The goods are in the opening stock, so nothing is received again in ACP; the vendor's invoice goes to accounting | Freeze | | ☐ |
| Vehicle orders at the manufacturer | Own list, checked by vehicle sales, not together with parts orders | 2 weeks before | | ☐ |
| Purchase orders for external work | Close them with the workshop order they belong to | 2 weeks before | | ☐ |
| Live purchase orders | Retype after the import, old number as reference, link to imported workshop orders | Freeze | | ☐ |
| Open parts sales orders | Invoice everything delivered in the old system, retype orders waiting for parts | Last week | | ☐ |
| Customer deposits | Stay in accounting; note with amount and old document number on the order | Freeze | | ☐ |
| Open quotes and estimates | Retype only those the customer is still deciding on; the others expire in the old system | Last week | | ☐ |
| Open workshop orders | Close dead orders first, after invoicing what was delivered on them. Finish and invoice as many as possible; only confirmed live orders are imported | Last 2 weeks | | ☐ |
| Partly invoiced workshop orders | Finish in the old system; if not possible, new ACP order for the rest with the old number | Last week | | ☐ |
| Reserved cars, ordered cars | Signed lists; set reservations after the import, receive ordered cars as normal purchases | Freeze | | ☐ |
| Loaner and rental cars that are out | List with customer and return date; create the bookings in ACP | Freeze | | ☐ |
| Count of parts and cars | Count all cars and a sample of parts (the most valuable and the most sold), correct in the old system | Last week | | ☐ |
| Open warranty claims | Submit or close in the old system | Last week | | ☐ |
| Open vendor bills and receivables | Stay in accounting | – | | ☐ |

**Which open documents are live.** Old systems keep open documents for years. In a local test import most open orders of every kind were older than one year. The list from the old system is therefore marked before anybody checks it:

- "Probably dead": older than 12 months, or the workshop order or sale it belongs to is closed, or the same part was delivered later on another order.
- "Probably live": all others.

The mark only sorts the list. **A named person confirms every document**, also the dead ones, because delivered but not invoiced lines can be hidden there. Those are invoiced or written off by accounting before the document is closed. This applies to purchase orders, parts sales orders, workshop orders, quotes and vehicle orders. If the number of live documents is too high to retype in the freeze window, the import is decided again (ADR-0031 amendment B).

**Booking early in ACP.** An appointment in ACP is a planned workshop order with a date. Until go-live, staff create and move such orders only. They do not start work, book hours or parts, or issue estimates and invoices. Order numbers are used from this day on; that is intended. Planned orders of ACP and imported orders of the old system must not describe the same visit; the site lead compares both lists after the import.

Booking early needs customers and vehicles in the production tenant. Import them first, and load the changes with the final import. If go-live is moved, the planned orders are moved or cancelled by the site lead.

**Master data between the first and the final import.** The final import must run with "update existing" on (the default is off, and changed customers and vehicles would then be skipped). It overwrites corrections made in ACP in the meantime. Therefore master data is changed only in the old system until go-live; only what an appointment needs is created in ACP. A person reads the update list of the dry run before it is applied.

Mail is off until go-live, so ACP sends no confirmation for early appointments. Staff confirm by phone or from the old system.

## 5. Switch

The switch is at a month and VAT period boundary.

| Step | Owner | Time | Done |
|---|---|---|---|
| All documents of the last day are posted in the old system | | | ☐ |
| Till counted and closed | | | ☐ |
| Users of the old system set to read only | | | ☐ |
| Backup of the old system, restore tested | | | ☐ |
| Final extract, files checked against the manifest | | | ☐ |
| Restore point of ACP taken, immediately before the final import; time noted | | | ☐ |
| Import and reconciliation sheet complete | | | ☐ |
| Price sample check repeated | | | ☐ |
| Live orders retyped and checked | | | ☐ |
| Number series, users, roles, printers and mail sender checked | | | ☐ |
| Register checked, no payment taken (section 6) | | | ☐ |
| **Go or no-go**, signed by business lead, accounting and migration lead | | | ☐ |
| **After Go only:** old register retired, new register in use (section 6) | | | ☐ |
| Mail, push and interfaces switched on, one after the other | | | ☐ |

**No-go:** open the old system for writing again, note the reason, set a new date. The old register stays in use; that is why it is retired only after Go.

ACP must go back to the state before the final import. **Never import the next final extract on top of the failed one.** Opening stock is posted per cutover date: a second import with a new date adds the full quantity again and doubles the stock, and the dry run does not report it. Opening stock and open orders cannot be undone as a batch.

- Austria: export the start receipt and every zero receipt before restoring, and keep them with the project papers. They stay at the signing provider, but their record in ACP can be lost.
- If the register signed anything after the restore point, do not use it again: take it out of use at the provider and set up a new register with a new serial number. Otherwise a movement number that was already signed could be used twice.
- Engineering restores ACP to the restore point. Customers, vehicles and early appointments entered before it are kept. This restores the whole database, so it is only allowed while no other dealership works in it.
- Otherwise use a new, empty tenant: set it up again, import everything again, and retype the early appointments. The failed tenant is locked and its data is deleted under the processing agreement.
- Before the next attempt, check that parts stock, cars in stock and imported orders in ACP are zero.

## 6. Register

| Country | Before the switch | After Go |
|---|---|---|
| Austria | ACP register set up ([spec](../02-Feature-Specs/Finance/austrian-cash-register.md)): FinanzOnline web service user entered, start receipt checked and printed; or an external register, if the dealership keeps one | First cash entered as change money. Old register: closing receipt, data export stored, taken out of service with the tax office. At a year end the annual receipt comes first. |
| Germany | ACP register set up per site and tested with real devices and the test TSE; go-live list of [ADR-0057](../01-ADR/2026-12-24-german-cash-register.md) ("before switching on") complete; live TSE switched on, connection checked without a movement | First cash entered as change money; this is the first signed movement. The dealership reports register and TSE to the tax office within one month after the live TSE was switched on, also if Go is postponed. Old register: last daily closing, audit export stored, decommissioning reported within one month |

The tax adviser confirms the steps. **Register test before Go.** No payment and no cash is entered in the live register before Go, so nothing has to be corrected in the cash book.

- Austria: the start receipt with 0.00 is the test. A zero receipt can be added to test the printer.
- Germany: test payments are made in a test tenant with the test TSE only. In the live register only the connection is checked.

**Deposits.** Until the register can take deposits (slice 8 of the [spec](../02-Feature-Specs/Finance/german-cash-register.md)), customers pay them by bank transfer and the order carries a note.

## 7. Archive (before the licence of the old system ends)

- [ ] Export all issued invoices and credit notes as PDF, with a list of SHA-256 values.
- [ ] Copy linked files (scans, photos), not only the paths.
- [ ] Full backup with a description of the data structure; restore tested on another machine.
- [ ] Named archive owner. Retention: Austria at least 7 years, Germany 8 years for booking vouchers and 10 years for books, from the end of the calendar year. Longer when a tax case is open.
- [ ] Read access for a tax audit confirmed with the tax adviser.

## 8. Old Invoices After the Switch

| Case | What to do | Owner |
|---|---|---|
| Customer pays an old invoice at the counter | Register, "Alte Rechnung kassieren", with old number and date. It reaches accounting with the closing export. No settlement in ACP. | |
| Bank transfer for an old invoice | Accounting clears it | |
| Correction or credit note for an old invoice | The way agreed with the tax adviser; the old system is not opened again | |
| Customer returns a part from an old invoice | Stock correction in ACP with the old number; money as above | |
| Warranty question about an old repair | Read the old document in ACP | |

## 9. First Two Weeks

- One contact person per site, daily call, one list for all faults.
- Compare every day: invoices, register totals, stock movements of the ten best-selling parts.
- After the first month: accounting export checked by the accountant before the period is closed.
- Faults are corrected in ACP. Nobody posts in the old system.
