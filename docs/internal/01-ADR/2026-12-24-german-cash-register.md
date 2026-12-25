---
title: "ADR-0057: German Cash Payments Use a Connected External Register First"
date: "2026-12-24"
status: accepted
deciders: "Product Owner; tax adviser review pending"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - finance
  - cash-register
  - germany
  - compliance
---

# ADR-0057: German Cash Payments Use a Connected External Register First

## Status

**Accepted** — 2026-12-25 (Product Owner); proposed on 2026-12-24. Answers [AUT-4362](https://linear.app/auto-core-platform/issue/AUT-4362). The Product Owner decided to build on the best available knowledge and to correct later if the tax adviser disagrees. The legal part is own research and **not reviewed by a tax adviser**; acceptance does not change that. No schema or runtime change ships with this record. The contract is in the [feature spec](../02-Feature-Specs/Finance/german-cash-register.md).

Austria is not affected: it keeps the signing path of [at-settlement-rksv](../02-Feature-Specs/Finance/at-settlement-rksv.md).

## Context

A German dealership takes cash and card payments many times a day. ACP signs receipts for Austria only. For a German legal entity it can store the receipt number and date of an external register (`REQUIRED_EXTERNAL_KASSE`). There is no cash book, no till count and no daily closing in ACP.

A local test import from an older dealer system showed how a register is used in daily work: cash and card are both common; workshop, parts and vehicle invoices at the same till; some receipts covered several open items; a few left a rest open; deposits were frequent and nearly always named only the customer. That data is older than the German rules of 2020, so it shows the work, not the law.

### Legal position (sources read 2026-12-24)

| Topic | Finding | Source |
|---|---|---|
| Protection | Electronic recording systems need a certified technical security device (TSE). | [§ 146a (1) AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html) |
| Cash function | A system has a cash function when it **can** serve to record and process payments that are at least partly in cash. A cash drawer is not needed. | [AEAO on § 146a, no. 1.2 (30.6.2023)](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Elektronische_Kassensysteme/2023-06-30-AEAO-Par-146-AO.pdf) |
| Invoicing software | A guide of the German crafts federation says: an invoicing system that can record cash payments has a cash function and may only be placed on the market if a TSE can be connected. | [ZDH guide 2026, page 8](https://www.hwk-reutlingen.de/wp-content/uploads/zdh_praxishilfe_kassenfuehrung_2026.pdf) (not an official text) |
| Totals only | Bookkeeping programs that take over only the balanced totals of a register have no basic record function for cash. An electronic cash book that records only daily and closing values is treated differently from one that records sales. | [AEAO on § 146a, no. 1.5.3 (copy)](https://www.steuerschroeder.de/steuergesetze/aeao/146a); ZDH guide, page 9 |
| Vendor | Commercially advertising or distributing systems that do not meet the rules is forbidden. | [§ 146a (1) AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html) |
| Reporting | Purchase and decommissioning are reported to the tax office within one month. | [§ 146a (4) AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html) |
| Receipt | A receipt is mandatory for every business transaction. | [§ 146a (2) AO](https://www.gesetze-im-internet.de/ao_1977/__146a.html) |
| Retention | Books and records 10 years, booking vouchers 8 years, other records 6 years. | [§ 147 (3) AO](https://www.gesetze-im-internet.de/ao_1977/__147.html) |
| Audit export | DSFinV-K 3.0 is mandatory for records after 31.12.2028 and may be used for records after 31.12.2027. | [BZSt](https://www.bzst.de/DE/Unternehmen/Aussenpruefungen/DigitaleSchnittstelleFinV/digitaleschnittstellefinv_node.html) |

**New law of 21 December 2026** ([BGBl. 2026 I no. 412](https://www.recht.bund.de/bgbl/1/2026/412/VO.html); text read in the [buzer.de copy](https://www.buzer.de/gesetz/17897/index.htm), not in the official PDF):

- **From 1 January 2027** ([Art. 1](https://www.buzer.de/gesetz/17897/a347930.htm), [Art. 5](https://www.buzer.de/gesetz/17897/a347934.htm)): it is forbidden to use software that serves to change the records afterwards or that does not pass data directly to the TSE (§ 146a (1) sentence 5 AO), and to sell such software (§ 146c AO). Both can be a criminal offence (§ 374a AO).
- An electronic register becomes mandatory (§ 146b AO) above EUR 100,000 total turnover per calendar year, except with less than EUR 12,000 cash turnover. For businesses above the limit in 2026 this applies from 1 January 2028. For a limit first exceeded in 2027 or later it applies from 1 July of the following year.
- From 1 January 2028 the electronic receipt in a standard format is the rule. A paper receipt remains allowed.
- From 1 January 2028 a change of the TSE must be reported too.

**Effect on ACP:** software that lets staff record a cash payment for a German site may itself be a system with a cash function. "Mark invoice as paid in cash" is therefore not a harmless feature, and today's entry of a receipt number by hand is not proven to be safe either. Whether *assigning* a finished register receipt to an invoice counts as recording a payment is not answered by the sources read. A tax adviser has to answer it.

**Working assumption (2026-12-25):** assigning a finished and signed register receipt to an invoice is not a cash record, because the sale is already recorded and secured in the register. This is an assumption, not a confirmed answer. The design keeps the cost of an error small: ACP never takes cash first, and the assignment can be switched off per legal entity (`OFF`), after which only daily totals are taken over.

## Decision Drivers

- No German site goes live with a legal gap.
- Counter staff should not type amounts twice.
- ACP should not take on permanent register compliance before the first German customer runs.

## Decision

### 1. Phase 1: a connected external register

- The register product, not ACP, records the cash transaction, signs it, prints the receipt, counts the till, closes the day and creates the audit export.
- **ACP is never the first record of a payment.** The register takes the payment. After that ACP stores a reference to the finished receipt.
- ACP sends the amount to pay with one or more invoice numbers, or a customer number for a deposit. It gets back receipt number, date, payment type, amount and register number.
- ACP stores this as `SETTLED_EXTERNAL`, the status that exists today.
- The connection is a small port (`ExternalRegisterPort`). The first adapter is written for the product the first German customer uses. No product is chosen here.

### 2. No own cash recording for German sites

For a German legal entity:

- ACP accepts `CASH` and `CARD` only as a reference to a finished receipt of the external register. The server refuses anything else, not only the screen.
- The wording is "Beleg der Kasse zuordnen", not "Zahlung erfassen". ACP prints no payment receipt.
- The payout of a customer credit is a bank transfer or refers to a register receipt.
- A deposit for a reserved car is taken on the register. Today the deposit field in ACP is a note. When deposits become payments (AUT-4444), the same rule applies to them. A German site needs this early, because deposits at the counter are common.
- Bank transfers and bank reconciliation are unchanged.

Assigning the receipt by hand (today's function) is the way for the first version and later for outages, under the working assumption above. If the tax adviser says no, the assignment is switched off, ACP takes over daily totals only, and invoices are cleared with data from accounting. That way gets its own issue when it is needed.

### 3. Requirements for the external register

1. TSE on the [BSI list](https://www.bsi.bund.de/DE/Themen/Unternehmen-und-Organisationen/Standards-und-Zertifizierung/Zertifizierung-und-Anerkennung/Listen/Zertifizierte-Produkte-nach-TR/Technische_Sicherheitseinrichtungen/TSE_node.html) with a valid certificate.
2. DSFinV-K export, and a written plan for version 3.0.
3. Daily closing with totals per payment type.
4. A documented interface that accepts amount, customer and invoice numbers and returns the receipt data.
5. Handles payments on an existing invoice (customer pays a debt, no new sale), one receipt for several invoices, partial payments, deposits without an invoice, and refunds.
6. Separate totals for takings, bank deposits and small expenses in the daily closing.
7. **Money laundering:** a warning when the cash payments of one customer reach the legal limit, also when they are split over several receipts. If the product cannot do this, the dealership describes a manual check in writing. ACP does not do it in phase 1. Read on 2026-12-25: [§ 10 (6a) GwG](https://www.gesetze-im-internet.de/gwg_2017/__10.html) names cash payments of at least EUR 10,000 for goods such as cars, made or accepted by the dealer or through third parties. How linked payments are added up, and the further duties, must be confirmed by an expert.
8. The customer reports the register to the tax office. ACP does not do this.

### 4. Phase 2 is a separate decision

An own German register on a cloud TSE is decided after the pilot, in a new ADR. Triggers: at least two German customers ask for it, or no suitable register offers a usable interface. ACP already uses fiskaly for Austria, so its German services are the first to check. Cash book, till count, daily closing, receipt, outage handling and long-term archive would still be built by us. According to the [SIGN DE service description](https://workspace.fiskaly.com/pm-hub/service-descriptions/sign-de/2026-03-24), storage beyond three months is not included.

## Consequences

### Positive

- Lower legal risk than an own register, provided that ACP cannot be the first record of a payment.
- Existing settlement status and tables are reused; only slice 3 adds two tables, for register results and their allocation to invoices.
- The port allows an own register later without changing the invoice screens.

### Negative

- Staff work with two systems, and the customer pays for a second product.
- ACP depends on the interface of the chosen product.
- Differences between ACP and the register must be found and explained every day.

### Neutral

- Austria and Austrian legal entities keep their behaviour.
- The accounting export of register takings stays with the register in phase 1, to avoid booking twice.
- `RksvMode` has an Austrian name but already carries the external mode for Germany. Renaming is not part of this decision.

## Alternatives Considered

### Direction

| Option | Pros | Cons |
|---|---|---|
| **Connected external register** | Lower legal risk, medium effort | Two systems, tax adviser review of the hand-over pending. **Recommended for phase 1.** |
| Receipt number by hand only | Nothing to build | Typing errors, no closing totals. Fallback only. |
| Own register with cloud TSE now | Best work flow | High effort, permanent legal upkeep, new rules from 2028 |

### Open source first

Read on 2026-12-24 from repositories, package registries and documentation. Nothing was installed.

| Project | Finding | Result |
|---|---|---|
| [Odoo](https://github.com/odoo/odoo) | German register support is documented through a commercial TSE service; the German register modules were not found in the public repository. | Not usable alone |
| [OCA point of sale](https://github.com/OCA/pos) (AGPL-3.0) | No German TSE module found | No |
| [erpnext_tse](https://github.com/Rocket-Quack/erpnext_tse) (GPL-3.0) | Works inside ERPNext only | No |
| [jotti](https://github.com/nicograef/jotti) | Covers most functions, but the source may not be used or copied | No |
| [vetsoft](https://github.com/vetsoft-de/vetsoft) (GPL-2.0) | Cash book and TSE in PHP; repository two weeks old | No |
| [fiskaltrust launcher](https://github.com/fiskaltrust/middleware-launcher) (EUPL-1.2) | Hosts middleware packages; it could not be verified that the German signing code is public | Check in phase 2 |
| [TWEECORE/dsfinvk](https://github.com/TWEECORE/dsfinvk) (Apache-2.0) | Creates and checks DSFinV-K 2.4, new, Go | Test tool for phase 2 |
| [python-dsfinvk](https://github.com/pretix/python-dsfinvk), [dsfinvk-java](https://github.com/opencore/dsfinvk-java) (Apache-2.0) | Libraries for the audit export in Python and Java; the version they support must be checked | Reference for phase 2 |
| [Portalum.Zvt](https://github.com/Portalum/Portalum.Zvt) (MIT) | Card terminal protocol, C# | Local helper for phase 2 |

**Result:** no open source register covers the German rules and fits ACP. A certified TSE is a commercial product in every option.

## Implementation Strategy

0. Tax adviser review of the hand-over. It runs next to steps 1 and 2 and no longer blocks them.
1. Rules for German legal entities, including margin-scheme invoices, credit payouts and wording.
2. Daily comparison of register totals and ACP payments per site, with typed totals.
3. `ExternalRegisterPort` and the first adapter, after the product is known.

## Validation

Product Owner accepted this direction on 2026-12-25.

Before the first German site goes live (if one of the adviser points is still open, the dealership and the Product Owner record in writing that they start without it):

- [ ] Tax adviser confirmed in writing: whether assigning a finished register receipt to an invoice (by hand or by interface) gives ACP a cash function; whether ACP must offer a TSE connection because of it.
- [ ] Tax adviser confirmed in writing: card-only payments; deposits; margin-scheme vehicles; money collected for others; retention period per record type; whether publishing the source code counts as distribution.
- [ ] An expert confirmed the money laundering duties of a car dealer: limit, linked payments, identification, records.
- [ ] The current AEAO text was checked. The official version of 30.6.2023 and a copy of the 2026 handbook were read here; neither covers the law of 21 December 2026.
- [ ] The register product meets all points of section 3, with evidence.
- [ ] One test day was closed and the totals match ACP.

## Pragmatic Enforcer Analysis

| Aspect | Score | Note |
|---|---|---|
| Necessity | 9/10 | A German dealership cannot go live without a legal way to take cash. |
| Complexity | 3/10 | One server rule, one comparison, one port. |
| Ratio | 0.33 | Appropriate. |

Simpler option: keep typing the receipt number. It rests on the same assumption and gives no daily control.

## References

- [German cash register spec](../02-Feature-Specs/Finance/german-cash-register.md)
- [AT settlement and RKSV](../02-Feature-Specs/Finance/at-settlement-rksv.md), [Country pack](../02-Feature-Specs/Platform/country-pack.md)
- [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0040](2026-11-18-bank-reconciliation.md), [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md)

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Issues | AUT-4362; slice 1: AUT-4483, AUT-4488, AUT-4489, AUT-4490; slice 2: AUT-4491; slice 3: AUT-4492; tax adviser review: AUT-4493; related AUT-4344, AUT-4346 |
