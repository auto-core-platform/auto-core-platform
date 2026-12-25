---
title: "ADR-0057: ACP Is the Cash Register for German Sites, Signed by a Cloud TSE"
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

# ADR-0057: ACP Is the Cash Register for German Sites, Signed by a Cloud TSE

## Status

**Accepted** — 2026-12-25 (Product Owner). Answers [AUT-4362](https://linear.app/auto-core-platform/issue/AUT-4362).

The proposal of 2026-12-24 recommended a connected external register. The Product Owner decided differently on 2026-12-25: **ACP alone is the register, there is no separate register device or register product.** ACP is built on the best available knowledge and corrected later if the tax adviser disagrees. The legal part is own research and **not reviewed by a tax adviser**. No schema or runtime change ships with this record. The contract is in the [feature spec](../02-Feature-Specs/Finance/german-cash-register.md).

On the same day the Product Owner decided that **Austria and Germany are both supported** with one register in ACP. Austria is described in the [Austrian register spec](../02-Feature-Specs/Finance/austrian-cash-register.md). The legal part below is about Germany; the Austrian rules are in that spec.

## Context

A German dealership takes cash and card payments many times a day. ACP signs receipts for Austria only, and that path is not connected to the live service yet (`FISKALY_SIGN_AT_LIVE_WIRED = false`). For a German legal entity ACP can store the receipt number of an external register. There is no cash book, no till count and no daily closing.

Typical daily work: cash and card are both common; workshop, parts and vehicle invoices are paid at the same till; one payment can cover several invoices; deposits often name only the customer.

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

**Effect on ACP:** as soon as staff can record a cash payment, ACP is a system with a cash function. It then needs a certified TSE, receipts, an audit export and reporting data, and it may not be offered in Germany without them.

### What the cloud TSE provides

Read on 2026-12-25:

| Point | Finding | Source |
|---|---|---|
| Hardware | None needed at the dealership for the signature: "platform-independent and software-only" | [SIGN DE API 2.2.3](https://workspace.fiskaly.com/api/sign-de/) |
| Who runs it | The provider runs the signing component (SMAERS) in a data centre in Frankfurt. It "must not be operated by the PoS vendor, taxpayer or an entity dependent on the taxpayer". | same |
| Certificate | BSI-K-TR-0717-2025, valid until 30 March 2033, with conditions, and only as long as the related certificate BSI-K-TR-0635-2024 (until **24 May 2027**) is renewed. It names local and cloud installation and is bound to the listed operating environments. | [conformity report](https://developer.fiskaly.com/assets/BSI-K-TR-0717-2025-Konformitaetsreport.pdf) |
| Paying an existing invoice | The official export rules contain this case: business case `Forderungsaufloesung`, amount in the 0 % field, no VAT a second time | [DSFinV-K 2.4](https://www.bzst.de/DE/Unternehmen/Aussenpruefungen/DigitaleSchnittstelleFinV/digitaleschnittstellefinv_node.html), chapter on business cases and annex I |
| TSE fails | The register may be used further. The failure must be visible on the receipt, documented with time and reason, and repaired without delay. The duty to give a receipt remains. | [AEAO on § 146a, no. 1.14](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Elektronische_Kassensysteme/2023-06-30-AEAO-Par-146-AO.pdf) |
| Audit export | The provider has an API that takes daily closings and creates the DSFinV-K file | [DSFinV-K API 1.27](https://workspace.fiskaly.com/specs/spec-dsfinvk.json) |
| Storage | The provider keeps the data for three months only | [service description](https://workspace.fiskaly.com/pm-hub/service-descriptions/sign-de/2026-03-24) |

**Known legal doubt:** a [paper of a chamber of crafts](https://www.hwk-chemnitz.de/fileadmin/user_upload/Bilder-Ebene1-2/Magazin/Betriebsfuehrung/Kasse/Aktuelle-Informationen-cloudbasierten-TSEs.pdf) (file from 2022) and the [ZDH guide 2026](https://www.hwk-reutlingen.de/wp-content/uploads/zdh_praxishilfe_kassenfuehrung_2026.pdf) say that a cloud TSE needs protection of the user's environment, and that it was unclear whether the signing component may run in the cloud. The paper is older than the certificate above. No source read settles the question for a register that runs completely in a browser. We ask the provider for a written statement before the first real site.

## Decision Drivers

- One system for staff; nobody types an amount twice.
- No separate register device or product.
- No sale of an unprotected register: signature, receipt and export belong together.
- Decisions can be corrected later without changing stored records.

## Decision

1. **ACP is the register.** Cash and card payments of a German site are recorded in ACP, signed by a cloud TSE, and ACP issues the receipt. An ordinary computer or tablet, a receipt or office printer and a place for the cash are still needed; they are not register devices.
2. **Provider: fiskaly SIGN DE V2**, called only from the ACP server. ACP already uses the same provider's contract for Austria. The provider sits behind a small port, so another certified cloud TSE can replace it.
3. **New fiscal mode `REQUIRED_ACP_TSE`**, for German legal entities only. `REQUIRED_ACP_RKSV` is for Austria only. The external mode stays in the code for sites that already use it; German sites are not guided to it.
4. **One register for both countries.** Screen, cash book, count and closing are the same. Signing, failure handling and exports are a part per country.
5. **One TSS per site, one client per register.** A site can have several registers, for example workshop and parts counter.
6. **An invoice stays an invoice.** Its payment is a settled receivable (`Forderungsaufloesung`) with the invoice as reference and the amount in the 0 % field. VAT was already shown on the invoice. The rule is the same for standard and margin-scheme invoices. It holds for companies taxed on agreed payments (Sollversteuerung). A company taxed on payments received (§ 20 UStG) needs other VAT keys; until that is built, the mode is refused for it. An invoice of the old system is paid the same way, with its old number; ACP creates no invoice for it.
7. **Bank transfers are not register business** and stay as they are.
8. **Everything that moves cash is recorded, and signed in Germany:** payments, refunds, change money, bank deposits, small expenses, private deposits and withdrawals, count differences. Cash can never be negative.
9. **A daily closing per register** with count and consecutive number. Closed days do not change; a mistake is corrected with a new entry.
10. **If the TSE fails, work continues.** The payment is stored, the receipt says that the TSE has failed, and time and reason are logged. ACP does not sign such a payment later as if it had been signed in time; the export carries the error instead. Austria is different: there the receipt is signed afterwards.
11. **A receipt is created for every payment**, printed or offered electronically with the customer's consent.
12. **Export and archive are part of the first version:** DSFinV-K through the provider's API and the raw TSE export. ACP archives both, because the provider keeps them for three months only.
13. **Switched off by default.** A register with the test TSE works only in a non-production ACP environment or a test tenant, never for real invoices. The live environment is switched on per legal entity by an owner, only when the list "before switching on" below is complete.

## Consequences

### Positive

- One system, no double entry, no comparison between two systems.
- Austrian and German sites work with the same screen, cash book and closing.
- The margin-scheme problem disappears for this path, because a payment carries no VAT.

### Negative

- ACP becomes a register vendor with permanent legal upkeep. The rules change in 2027, 2028 and 2029 (see above).
- Costs per TSS and dependency on one provider and on the internet connection.
- A mistake in the register concerns the dealership's tax audit directly.

### Neutral

- The dealership, not ACP, reports its registers to the tax office. ACP shows the data needed.
- Card terminals are not connected in the first version. Staff take the card payment on the terminal and choose "card" in ACP.

## Alternatives Considered

| Option | Pros | Cons |
|---|---|---|
| **ACP as register with cloud TSE** | One system, best work flow, no device | Most work, permanent upkeep. **Chosen by the Product Owner.** |
| Connected external register | Lower legal risk, less to build | Second product, daily comparison, amounts in two systems. Recommended on 2026-12-24, rejected on 2026-12-25. |
| TSE stick or card in a local device | Works without internet | Hardware at every site; contradicts the decision |

### Open source first

Read on 2026-12-24 from repositories, package registries and documentation. Nothing was installed.

| Project | Finding | Result |
|---|---|---|
| [Odoo](https://github.com/odoo/odoo) | German register support is documented through a commercial TSE service; the German register modules were not found in the public repository. | Not usable alone |
| [OCA point of sale](https://github.com/OCA/pos) (AGPL-3.0) | No German TSE module found | No |
| [erpnext_tse](https://github.com/Rocket-Quack/erpnext_tse) (GPL-3.0) | Works inside ERPNext only | No |
| [jotti](https://github.com/nicograef/jotti) | Covers most functions, but the source may not be used or copied | No |
| [vetsoft](https://github.com/vetsoft-de/vetsoft) (GPL-2.0) | Cash book and TSE in PHP; repository two weeks old | No |
| [fiskaltrust launcher](https://github.com/fiskaltrust/middleware-launcher) (EUPL-1.2) | Hosts middleware packages; it could not be verified that the German signing code is public | Second provider to check if fiskaly fails |
| [TWEECORE/dsfinvk](https://github.com/TWEECORE/dsfinvk) (Apache-2.0) | Creates and checks DSFinV-K 2.4, new, Go | Test tool |
| [python-dsfinvk](https://github.com/pretix/python-dsfinvk), [dsfinvk-java](https://github.com/opencore/dsfinvk-java) (Apache-2.0) | Libraries for the audit export in Python and Java; the version they support must be checked | Reference |
| [Portalum.Zvt](https://github.com/Portalum/Portalum.Zvt) (MIT) | Card terminal protocol, C# | Later, for card terminals |

**Result:** no open source register covers the German rules and fits ACP. A certified TSE is a commercial product in every option. The register logic is built in ACP; [DFKA taxonomy](https://dfka.net/taxonomie/) and DSFinV-K are the data model to follow.

## Implementation Strategy

1. Mode, registers, movements and closings in the data model.
2. SIGN DE adapter with recorded test answers, then the provider's test environment.
3. Take payments, including one payment for several invoices; receipt; failure handling.
4. Cash movements, refunds, count and daily closing.
5. DSFinV-K and TSE export, archive, reporting data.
6. Accounting export of the register.
7. Deposits, after AUT-4444.

## Validation

For a real Austrian site the list in the Austrian spec counts. Before the live environment is switched on for a real German site (if an adviser point is still open, the dealership and the Product Owner record in writing that they start without it):

- [ ] Contract with the provider, and its written statement on use from a browser-based register whose server runs in the cloud.
- [ ] The provider confirmed that the related certificate is renewed beyond 24 May 2027.
- [ ] Tax adviser reviewed: payment of an invoice as `Forderungsaufloesung`, also when invoice and payment happen at the counter in one go; refunds; deposits, also for margin-scheme cars; retention periods; whether each workstation with a browser counts as a register to be reported.
- [ ] An expert confirmed the money laundering duties. [§ 10 (6a) GwG](https://www.gesetze-im-internet.de/gwg_2017/__10.html) names cash payments of at least EUR 10,000 for goods such as cars.
- [ ] The current AEAO text was checked. The official version of 30.6.2023 was read here.
- [ ] DSFinV-K export of a test week was checked with an independent tool.
- [ ] Failure test: TSE not reachable, printer not working, lost answer.
- [ ] Procedure documentation (Verfahrensdokumentation) for the register exists.
- [ ] The report to the tax office is prepared and a responsible person at the dealership is named.

After the live environment is switched on:

- [ ] The dealership reports register and TSE to the tax office **within one month**. The serial numbers needed for it exist only now. Owner: the person named above. This does not block taking payments.

## Pragmatic Enforcer Analysis

| Aspect | Score | Note |
|---|---|---|
| Necessity | 9/10 | A German dealership cannot go live without a legal way to take cash. |
| Complexity | 7/10 | Signing, cash book, closing, export and archive belong together. |
| Ratio | 0.78 | Accepted by the Product Owner for one system without a second product. |

## References

- [German cash register spec](../02-Feature-Specs/Finance/german-cash-register.md), [Austrian cash register spec](../02-Feature-Specs/Finance/austrian-cash-register.md)
- [AT settlement and RKSV](../02-Feature-Specs/Finance/at-settlement-rksv.md), [Country pack](../02-Feature-Specs/Platform/country-pack.md)
- [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0040](2026-11-18-bank-reconciliation.md), [ADR-0031](2026-10-19-incadea-migration-hard-cutover.md)
- [KassenSichV](https://www.gesetze-im-internet.de/kassensichv/BJNR351500017.html), [SIGN DE specification](https://workspace.fiskaly.com/specs/sign-de-v2.json)

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Issues | AUT-4362; follow-up issues: see the feature spec; tax adviser review: AUT-4493 |
