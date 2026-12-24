# Dealer Cutover Runbook

How a dealership moves from an old dealer system to ACP. Strategy: [ADR-0031](../01-ADR/2026-10-19-incadea-migration-hard-cutover.md) with its amendment of 2026-12-24. Valid for every old system, for Austria and Germany.

**Status: draft (AUT-634).** The steps for open processes and for Germany follow proposed decisions. Not yet used for a real switch. Copy this file for each project and keep the filled copy, names and numbers **outside** this public repository.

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
| Register path decided per legal entity (section 6) | | | ☐ |
| Accounting export tested with the accountant | | | ☐ |
| Archive owner and archive format agreed with the tax adviser (section 7) | | | ☐ |
| Outgoing mail, push and webhooks are off in the rehearsal tenant | | | ☐ |

## 2. Rehearsals (one or two)

Suggested: about six and three weeks before the switch.

1. Extract, validate files and manifest, dry run, apply in the order of ADR-0031 section 4. Opening stock of cars follows parts stock.
2. Fill the reconciliation sheet (section 3).
3. Run the sample check: at least 20 parts per site, chosen by sales, compare sales price, cost and quantity. Include parts whose price differs between sites.
4. Let staff of each role work through one normal day.
5. Import the same files again: nothing may change.
6. Measure the time from the freeze to the end of the check. It must fit into the planned window with reserve.
7. Count live open purchase orders, parts sales orders and appointments. Decide retyping or import (ADR-0031 amendment B).

A blocking difference needs a correction and another rehearsal.

## 3. Reconciliation Sheet

One line per area. The switch is only possible when every difference is zero or explained and signed.

| Area | Old system | ACP | Difference | Explanation | Prepared by | Checked by |
|---|---|---|---|---|---|---|
| Customers, vehicles, vendors (count) | | | | | | |
| Parts (count) | | | | | | |
| Parts stock per site (quantity, value) | | | | | | |
| Cars in stock by kind and tax basis (count, value) | | | | | | |
| Open workshop orders (count, net) | | | | | | |
| Tyre sets (count) | | | | | | |
| History per year (count, net, VAT, gross) | | | | | | |
| Open items, customers (total, compared with accounting) | | | | | | |
| Rows left out, by reason | | | | | | |

## 4. Open Processes

| Process | What to do | Start | Owner | Done |
|---|---|---|---|---|
| New appointments after the switch | Book in ACP from the set day on (see below) | 2–4 weeks before | | ☐ |
| Appointments booked earlier | Retype from the old planner, second person checks | Last week | | ☐ |
| Open purchase orders | Receive deliveries, close dead orders in the old system, list the live rest | 2 weeks before | | ☐ |
| Live purchase orders | Retype after the import, old number as reference, link to imported workshop orders | Freeze | | ☐ |
| Open parts sales orders | Invoice everything delivered in the old system, retype orders waiting for parts | Last week | | ☐ |
| Customer deposits | Stay in accounting; note with amount and old document number on the order | Freeze | | ☐ |
| Partly invoiced workshop orders | Finish in the old system | Last week | | ☐ |
| Open warranty claims | Submit or close in the old system | Last week | | ☐ |
| Open vendor bills and receivables | Stay in accounting | – | | ☐ |

**Booking early in ACP.** An appointment in ACP is a planned workshop order with a date. Until go-live, staff create and move such orders only. They do not start work, book hours or parts, or issue estimates and invoices. Order numbers are used from this day on; that is intended. Planned orders of ACP and imported orders of the old system must not describe the same visit; the site lead compares both lists after the import.

Booking early needs customers and vehicles in the production tenant. Import them first, and load the changes with the final import. If go-live is moved, the planned orders are moved or cancelled by the site lead.

## 5. Switch

The switch is at a month and VAT period boundary.

| Step | Owner | Time | Done |
|---|---|---|---|
| All documents of the last day are posted in the old system | | | ☐ |
| Till counted and closed | | | ☐ |
| Users of the old system set to read only | | | ☐ |
| Backup of the old system, restore tested | | | ☐ |
| Final extract, files checked against the manifest | | | ☐ |
| Import and reconciliation sheet complete | | | ☐ |
| Price sample check repeated | | | ☐ |
| Live orders retyped and checked | | | ☐ |
| Number series, users, roles, printers and mail sender checked | | | ☐ |
| Register test receipt done | | | ☐ |
| **Go or no-go**, signed by business lead, accounting and migration lead | | | ☐ |
| Mail, push and interfaces switched on, one after the other | | | ☐ |

No-go: open the old system for writing again, note the reason, set a new date.

## 6. Register

| Country | Before the switch | On the day |
|---|---|---|
| Austria | Choose ACP signing or an external register per legal entity; register is started and tested | Old register: closing receipt, data export stored, taken out of service with the tax office. At a year end the annual receipt comes first. |
| Germany | External register meets the points of [ADR-0057](../01-ADR/2026-12-24-german-cash-register.md); reported to the tax office by the dealership | Old register: last daily closing, audit export stored, decommissioning reported within one month |

The tax adviser confirms the steps.

## 7. Archive (before the licence of the old system ends)

- [ ] Export all issued invoices and credit notes as PDF, with a list of SHA-256 values.
- [ ] Copy linked files (scans, photos), not only the paths.
- [ ] Full backup with a description of the data structure; restore tested on another machine.
- [ ] Named archive owner. Retention: Austria at least 7 years, Germany 8 years for booking vouchers and 10 years for books, from the end of the calendar year. Longer when a tax case is open.
- [ ] Read access for a tax audit confirmed with the tax adviser.

## 8. First Two Weeks

- One contact person per site, daily call, one list for all faults.
- Compare every day: invoices, register totals, stock movements of the ten best-selling parts.
- After the first month: accounting export checked by the accountant before the period is closed.
- Faults are corrected in ACP. Nobody posts in the old system.
