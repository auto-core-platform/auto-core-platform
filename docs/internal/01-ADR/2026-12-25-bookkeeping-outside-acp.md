---
title: "ADR-0058: The General Ledger Stays Outside ACP"
date: "2026-12-25"
status: accepted
deciders: "Claude for the Product Owner; tax adviser review pending"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - finance
  - accounting
  - export
---

# ADR-0058: The General Ledger Stays Outside ACP

## Status

**Accepted** for the Product Owner by Claude and confirmed by the Product Owner, 2026-12-25; tax points open (AUT-4493); implemented in part (rule 4 “delivered once” and taking a run back: AUT-4672).

This record sets the border between ACP and the accounting program. It extends the export contract of [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md). No schema or runtime change ships with it.

## Context

ACP replaces the old system of a dealership. ACP writes invoices, keeps stock, pays and collects. Somebody must also keep the books: general ledger, VAT return and year-end closing. Until now no record says where that happens and which numbers ACP must deliver.

ACP already creates booking files. The code was checked on 2026-12-25:

- The export covers sales invoices, credit notes, stock corrections, supplier invoices, supplier credits, write-offs, purchases of cars and their offsets (`apps/core-api/src/finance/accounting-export/accounting-export.types.ts`).
- Only the DATEV profile is released. RZL and BMD are switched off by default until they are tested (`apps/core-api/src/finance/accounting-profile/accounting-profile.codes.ts`, `bmd-profile.codes.ts`).
- Several kinds of business events never reach the accounting program. The [table below](#business-events) lists them.

## Decision Drivers

- The books must be complete: every business event arrives exactly once, or a person knows that it must be entered by hand.
- Bookkeeping law and VAT returns change every year and differ between Austria and Germany.
- Dealerships already work with a tax office and its program.
- Staff in the dealership need open items and stock values every day, not once a month.

## Decision

1. **ACP gets no general ledger.** An external accounting program or the tax office keeps the ledger, the VAT return and the year-end closing.
2. **ACP leads for the sub-ledgers:** open items of customers and suppliers, stock value of parts, and value of cars in stock. The ledger holds the totals. If they differ, the cause is found and corrected with a new entry. No side is overwritten silently.
3. **Every kind of business event has one defined way** into the accounting program: export, or a named manual entry. A new feature that moves money, stock or receivables names its way before it is built.
4. **Everything is delivered once.** An exported event is marked. A correction is a new event.
5. **Month end compares ACP with the ledger** (AUT-370), see [below](#month-end-comparison).
6. **Before a cutover** the target program and the tax office are named, the accounts are agreed, and one test import is checked (AUT-4273). Without this the dealership does not start.
7. **What ACP shows is not a balance sheet.** Reports in ACP are for running the business.

### Who does what

| Task | ACP | Accounting program or tax office |
|---|---|---|
| Invoices, credit notes, payments, cash register | leads | receives |
| Open items and dunning | leads | total per account |
| Value of parts and cars | leads | total per account |
| General ledger, trial balance, profit and loss | – | leads |
| VAT return, recapitulative statement | delivers the data | leads |
| Fixed assets, payroll, rent, loans, taxes | – | leads |
| Accruals and year-end closing | delivers lists | leads |

## Business Events

"Exported" means: contained in the booking file of `finance/accounting-export`. "Planned" means: an issue describes it. "Missing" means: neither code nor an issue was found. The Linear search was by keywords, so an issue with other words may exist.

### Sales and customers

| Event | State | Evidence and issue |
|---|---|---|
| Sales invoices (parts, workshop) | Exported | `accounting-export-candidates.ts`. RZL and BMD: only standard VAT; 0 % is left out or blocked (`accounting-export-allocation-rules.ts`), planned in AUT-3330 |
| Vehicle sale, standard VAT | Exported; with a trade-in for DATEV only, **blocked for RZL and BMD** | same, and `accounting-export-trade-in.ts` (AUT-4507) |
| Vehicle sale, margin scheme, also with trade-in | Exported for DATEV if switched on; **missing for RZL and BMD** | `accounting-export-margin.ts`, `accounting-export-left-out.ts` |
| Customer credit notes and their reversal | Exported | kinds `CREDIT_NOTE`, `CREDIT_NOTE_REVERSAL` |
| **Period of supply** when it differs from the invoice date | Exported for DATEV if switched on; **missing for RZL and BMD** | `accounting-export-supply-period.ts`; format findings in the three export specs (AUT-4535) |
| Write-off of small amounts and cash discount | Exported | `accounting-export-write-offs.ts` |
| Bad debts, and money received on them later | Exported | `accounting-export-bad-debt.ts` (AUT-4237): loss and VAT correction as separate postings, one VAT correction account per rate and margin VAT, with the month of uncollectability |
| Core charges | Planned | AUT-644 |
| Deposits | Planned | AUT-3338: deposit and final invoice, with their export. AUT-2925: bank payment without an invoice. AUT-4501 (register), AUT-4444 (vehicle). The bank payment itself is missing, see [Money](#money) |
| Warranty and goodwill billed to a payer | Exported as an invoice | A partial approval is open in AUT-4229 |
| **Manufacturer support and bonus as a receivable** | **Missing** | A bonus that arrives as a supplier credit is exported (AUT-2779). For support without such a credit there is no receivable; AUT-4487 covers only the value of the car, AUT-2925 only a bonus that arrives as a bank payment |

### Money

| Event | State | Evidence and issue |
|---|---|---|
| Customer payment by bank, and its reversal | Exported, unless the accounting program reads the bank statement | `accounting-export-customer-payments.ts` (AUT-4531), one booking per invoice with its number |
| Refund or offset of a customer credit | Exported; refunds count as bank payments, offsets are always exported | kinds `CUSTOMER_REFUND`, `CUSTOMER_OFFSET` (AUT-4531) |
| **Payment to a supplier**, with cash discount and offset | **Missing** | `PurchaseInvoicePayment` is not read by the export. AUT-4457 adds only the payment type |
| **Bank lines that ACP does not assign** (fees, wages, rent) | Manual entry | The accounting program reads the bank statement itself |
| Cash and card, per closing | Planned | AUT-4496, [ADR-0057](2026-12-24-german-cash-register.md) |

### Purchase and parts

| Event | State | Evidence and issue |
|---|---|---|
| Supplier invoices and supplier credits | Exported for DATEV and RZL with an expense account; **missing for BMD** | `accounting-export-purchase-invoices.ts`, `accounting-export-vendor-credit-notes.ts`. All parts go to one expense account, not to the stock account |
| Stock corrections, stock counts, transfer losses | Exported if they have a cost | `ADJUSTMENT` with `cost_basis`. **Corrections without a cost are skipped without a message** |
| **Parts issued to sales and workshop orders, and goods received** | **Missing** | `SALE_ISSUE`, `WORKSHOP_CONSUMPTION`, `PURCHASE_RECEIPT` and customer returns are not in the export |
| Own use | Planned | AUT-4516 |
| **Internal orders** | **Missing** | AUT-4379 stores the settlement but excludes the export |
| Transfers within one legal entity | Not needed | The value stays in the same company. Transfers between companies are refused (`stock-transfer-mutation.service.ts`) |

### Cars

| Event | State | Evidence and issue |
|---|---|---|
| Purchase of a car, and its offset against a customer invoice | Exported once | `accounting-export-vehicle-purchases.ts` (AUT-4417): vehicle stock account against the seller. Needs the accounts for vehicle stock and for private sellers |
| Trade-in | Exported with the sale invoice; the received car moves to stock | `accounting-export-trade-in.ts`, `accounting-export-margin.ts`: trade-in account against the customer. `accounting-export-vehicle-purchases.ts` (AUT-4528): vehicle stock account against the trade-in account. It must not be entered by hand as a purchase as well. `accounting-export-trade-in-returns.ts` (AUT-4883): a car returned with the take-back of its sale gets the opposite row once |
| Preparation cost (own workshop and external) | Exported once | `accounting-export-vehicle-costs.ts` (AUT-4528): vehicle stock account against the contra account for own work or external cost |
| Cost of the car when it is sold | Exported once | `accounting-export-vehicle-costs.ts` (AUT-4528): cost of sale account against the vehicle stock account; a take-back books the counter entry |
| Depreciation of demo cars, bonus on a car | Planned | AUT-4487 |

## How the Gaps Are Closed

### Parts: one monthly booking of the stock change

Purchases stay on the expense account, as today. Once per month ACP creates one entry per legal entity:

> change of the stock value in the month − all stock bookings that are exported on their own, with their sign

These are corrections today, own use after AUT-4516, and internal orders later. A new kind of stock booking with its own export line must be added to this list. The opening stock taken over at the cutover is not a change of the month: the first month starts from it.

Example: the stock is worth 100,000 at the start. Goods for 40,000 arrive and are invoiced. Goods with a cost of 35,000 are issued. A count finds a loss of 500. Oil for 200 is taken for own use. The stock at the end is worth 104,300, a change of +4,300. The monthly entry is 4,300 − (−500) − (−200) = 5,000.

| Account | Movement |
|---|---|
| Stock | 100,000 − 500 (correction) − 200 (own use) + 5,000 (monthly entry) = **104,300** |
| Parts expense | 40,000 − 5,000 = **35,000** |
| Stock differences | **500** |
| Own use | **200** |

A booking per stock movement was considered. It gives thousands of lines without more information for the tax office. The single movements stay in ACP. Goods received without an invoice, and invoices without goods, are shown as a separate list, because they explain a difference between stock and expense.

### Cars: every car is booked on its own

Cars are few and expensive, so ACP exports each event with the vehicle number: purchase, preparation cost, depreciation, and the cost at the sale. The balance of the car stock account is then the sum of the cars in stock.

**Parts used to prepare a stock car must not count twice.** `WORKSHOP_COST` contains the cost of these parts, and the same parts also lower the stock value in the monthly entry for parts. The contra account of the preparation cost must therefore take the part cost out of the expense again. The accounts are open for the tax adviser (point 8 [below](#open-points-for-the-tax-adviser)) and must be fixed before steps 5 and 6 are built.

### Money: a booking file instead of a list

Payments are exported against the customer or supplier account and a bank or transit account, with the invoice number as reference. Cash discount from a supplier corrects expense and input VAT. **One event has one way:** if the accounting program imports the bank statement and assigns the payments itself, the bank payment export is switched off for this company.

### Period of supply

VAT in Germany follows the month of supply, not the invoice date ([§ 13 (1) no. 1 a UStG](https://www.gesetze-im-internet.de/ustg_1980/__13.html)). In Austria the tax moves by one month if the invoice is issued after the month of supply ([§ 19 (2) no. 1 a UStG](https://www.jusline.at/gesetz/ustg/paragraf/19)). This matters for the [collective invoice for counter sales](../02-Feature-Specs/Finance/counter-sales-collective-invoice.md) and for every invoice written after the month of supply.

ACP will write the date of supply and the tax period into the file. An [article on the DATEV format](https://www.xictron.com/de/blog/datev-export-jahreswechsel-buchungsstapel-shop/) says that field 115 `Leistungsdatum` also needs field 116 and must be agreed with the tax adviser. The DATEV specification itself was not read. The function is therefore a setting per company, and RZL and BMD must be checked in their own formats.

## Month-End Comparison

AUT-370 is extended by a comparison per legal entity and month. ACP shows its value; accounting enters or imports the ledger balance.

| Value | ACP source | Issue |
|---|---|---|
| Customer open items | receivables on the last day | needs a value for a past date |
| Supplier open items | supplier invoices, credits and payments on the last day | needs a value for a past date |
| Stock value of parts | valuation on the last day | AUT-3146 |
| Value of cars in stock | sum per car on the last day | AUT-3608, AUT-3609, AUT-3623 |
| Transit accounts (card, bank, cash in transit) | must be zero or explained by single items | AUT-4496 |
| Goods received without an invoice | list and total | new |
| Delivered, not billed | list and total | [counter sales spec](../02-Feature-Specs/Finance/counter-sales-collective-invoice.md) |
| Events not exported or blocked | must be zero or explained | existing readiness page, to be extended |

A difference does not block the month. Accounting writes a reason, and the entry stays in the record. Setting the lock date follows [ADR-0003](2026-04-12-fiscal-lock-date.md) and [ADR-0051](2026-12-14-invoice-series-per-legal-entity.md).

## Consequences

### Positive

- The dealership keeps its tax office and program.
- ACP does not carry the yearly change of tax law for returns and balance sheets.
- Missing exports are now visible as a list and can be built one by one.

### Negative

- Two systems must be compared every month.
- Profit and loss in ACP stays a management view without rent, wages and depreciation.
- Until the gaps are closed, the tax office must enter these events by hand.

### Neutral

- Existing files and frozen booking data do not change.
- A direct connection to an accounting program instead of a file can come later. The border stays the same.

## Alternatives Considered

| Option | Pros | Cons |
|---|---|---|
| **External program, ACP delivers bookings** | Proven split; tax office stays responsible; most of it exists | Monthly comparison; export must be complete. **Chosen.** |
| Own general ledger in ACP | One system; daily balance; no export gaps | Charts of accounts, VAT returns, closing and audit data for two countries, forever; tax offices would still ask for their format |
| Embed an open source ERP ledger | Mature ledger, no licence fee | A second application with its own users, customers and invoices; data must be synchronised, so the comparison remains |
| Embed a ledger library or ledger database | Safe double entry inside ACP | Solves only the storage of entries. Accounts, VAT, closing and returns are still missing |

### Open source first

Repositories and licence files read on 2026-12-25. Nothing was installed.

| Project | Licence | Finding | Result |
|---|---|---|---|
| [ERPNext](https://github.com/frappe/erpnext) | GPL-3.0 | Full ledger, active. SKR03 and SKR04 are in the folder of verified charts; the Austrian chart is only in the folder "unverified". DATEV export is a separate project, [erpnext_datev](https://github.com/alyf-de/erpnext_datev) (GPL-3.0) | Complete ERP, not a part to embed |
| [Odoo Community](https://github.com/odoo/odoo) | LGPL-3.0 | Accounting base with modules `l10n_de` (SKR03, SKR04) and `l10n_at`. Further modules from OCA for [Germany](https://github.com/OCA/l10n-germany) (DATEV export) and [Austria](https://github.com/OCA/l10n-austria), AGPL-3.0. Which reports are only in the paid edition was not checked | Best open source candidate if a dealership wants its own program next to ACP |
| [Akaunting](https://github.com/akaunting/akaunting) | Business Source License | Free production use only up to two users, one company or 1,000 invoices; no accounting service for others | Not open source; does not fit |
| [Bigcapital](https://github.com/bigcapitalhq/bigcapital) | AGPL-3.0 | Active, TypeScript. German or Austrian rules were not checked | Complete application, not a part to embed |
| [Frappe Books](https://github.com/frappe/books) | AGPL-3.0 | Repository is archived | No |
| [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) | Apache-2.0 | Database for debits and credits | Storage only |
| [Formance Ledger](https://github.com/formancehq/ledger) | MIT | Ledger service in Go | Storage only |
| [Medici](https://github.com/flash-oss/medici) | MIT | Double entry for Node.js, needs MongoDB | Other database than ACP |
| [Beancount](https://github.com/beancount/beancount) | GPL-2.0 | Bookkeeping in text files, Python | Useful at most as a test tool |

**Result:** there are good open source ledgers, but none removes the need to deliver complete events from ACP. That work is the same in every option. So it comes first. A dealership may use Odoo or ERPNext as its external program later; this needs its own export profile.

## Implementation Strategy

In this order. Each step is its own issue.

| Step | Ticket title | Needs | Existing issue |
|---|---|---|---|
| 1 | Accounting export: show every event that is not exported, also stock corrections without a cost | – | AUT-4527 |
| 2 | Accounting export: period of supply per company (slice 7 of the counter sales spec) | – ; only its use for the counter collective invoice needs slice 4 of that spec | AUT-4535 |
| 3 | Accounting export: customer bank payments, refunds and offsets as bookings | 1 | AUT-4531; AUT-2925 for payments without an invoice |
| 4 | Accounting export: supplier payments with cash discount and offsets | 1, AUT-4457 | AUT-4532 |
| 5 | Accounting export: monthly stock change for parts | 1, AUT-3146 | AUT-4533; AUT-4516 for own use |
| 6 | Accounting export: preparation cost and cost at the sale for stock cars | AUT-4417 | AUT-4528; AUT-3589, AUT-4363 |
| 7 | Month end: compare ACP with the ledger | 3 to 6 | AUT-4539; AUT-370 |
| 8 | Accounting export: internal orders | 5, AUT-4379 | AUT-4536 |
| 9 | Accounting export: bad debts with VAT correction (done) | AUT-4237 | AUT-4237 |
| 10 | Manufacturer support as a receivable, with payment and export | 3, AUT-4487 | AUT-4557 |
| 11 | Accounting export RZL and BMD: margin scheme; BMD also supplier invoices | approval by the tax office; when a dealership needs it | AUT-4529; AUT-3330 for 0 % |

## Validation

Before a dealership starts (AUT-4273):

- [ ] Accounting program, tax office and contact person are named.
- [ ] The accounts are agreed: customers, suppliers, revenue, expense, stock, cars, transit, differences.
- [ ] For every row of the event table it is written down: export or manual entry, and who does it.
- [ ] It is decided whether bank payments come from ACP or from the bank statement.
- [ ] One test month with every exported kind was imported and checked by the office.
- [ ] The opening values of open items, parts and cars are the same in ACP and in the ledger.

After the first month:

- [ ] All values of the month-end comparison are equal or have a written reason.
- [ ] A second import of the same file creates no second booking, or the office knows how to prevent it.

## Open Points for the Tax Adviser

To be added to AUT-4493:

1. Is one monthly entry for the stock change enough, and on which accounts?
2. How should the date of supply and the tax period be delivered?
3. Is own preparation work on a stock car added to its value, and at which rate?
4. How are goods received without an invoice booked at year end?
5. Which account and VAT treatment does manufacturer support get?
6. Are internal orders booked at all, and if yes at cost?
7. On which account does own use of parts go, and is the monthly stock entry reduced by it as described?
8. Against which account is the preparation cost of a stock car booked, so that its parts are not counted both as parts expense and as car value?

## Pragmatic Enforcer Analysis

| Aspect | Score | Note |
|---|---|---|
| Necessity | 9/10 | Without a clear border the books of a dealership are incomplete after the cutover. |
| Complexity | 5/10 | It extends the existing export and adds a comparison. No new platform. |
| Ratio | 0.56 | An own ledger would cost much more and still need an export. |

## References

- [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md), [ADR-0040](2026-11-18-bank-reconciliation.md), [ADR-0043](2026-12-04-receivables-and-dunning.md), [ADR-0051](2026-12-14-invoice-series-per-legal-entity.md), [ADR-0052](2026-12-21-controlling-dimensions.md), [ADR-0057](2026-12-24-german-cash-register.md)
- [DATEV export](../02-Feature-Specs/Finance/datev-accounting-export.md), [RZL export](../02-Feature-Specs/Finance/rzl-accounting-export.md), [BMD export](../02-Feature-Specs/Finance/bmd-accounting-export.md)
- [Collective invoice for counter sales](../02-Feature-Specs/Finance/counter-sales-collective-invoice.md)

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Issues | AUT-370 (month end), AUT-4273 (test import), AUT-4493 (tax adviser); the missing exports are in the table under [Implementation Strategy](#implementation-strategy) |
