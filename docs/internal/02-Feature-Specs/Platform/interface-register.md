---
title: "Interface Register: What a Dealership Needs and What ACP Has"
date: "2026-12-24"
module: Platform
status: proposed
linear-project: ""
linear-milestone: ""
tags: [feature-spec, platform, integration, migration]
---

# Interface Register

## Summary

A list of the interfaces a dealership usually needs, the state in ACP and the open source libraries that fit. First version for [AUT-4259](https://linear.app/auto-core-platform/issue/AUT-4259). State checked in the code of `main` eef7928f, libraries read on 2026-12-24. Nothing was installed.

Owner, contract, test access and support contact differ per dealership. They are kept in the project copy, not here.

## Rules

1. Check open source first. Build only if nothing fits.
2. A library is hidden behind an own port or adapter, with a fixed version. Young packages get their own test files with known results.
3. MIT, Apache-2.0, ISC and BSD can be used directly. MPL-2.0 and EUPL-1.2 need a short licence check. GPL and AGPL code is not copied; it is a reference.
4. "In code" does not mean "tested with the real partner". That needs evidence.

## Register

| Need | State in ACP | Library or standard | Next step |
|---|---|---|---|
| Accounting export DATEV, BMD, RZL | In code | [datev-extf](https://github.com/seamless-engineering/datev-extf) (MIT, one release, no users visible) | Keep own serializer; library too young |
| Bank statement camt.053 | In code | [camt053](https://github.com/financica/ts-libs) (MIT, young) | Keep own parser |
| Payment file to the bank (SEPA) | Missing | [sepa.js](https://github.com/kewisch/sepa.js) (MPL-2.0) or [sepa-xml-ts](https://github.com/codewithagents/sepa-xml-ts) (MIT, first published June 2026) | Only if a dealer pays bills or collects from ACP; accounting can do it |
| Bank connection (EBICS) | Missing | [ebics-client](https://github.com/node-ebics/node-ebics-client) (MIT) | Later; file upload is enough |
| E-invoice, outgoing | Decided in [ADR-0054](../../01-ADR/2026-12-22-structured-e-invoicing.md) | [KoSIT validator](https://github.com/itplr-kosit/validator) (Apache-2.0) as in the ADR | Follow ADR-0054 |
| E-invoice, incoming | Not checked here | [facturx](https://github.com/stafyniaksacha/facturx) (MIT) reads hybrid PDFs | Decide with the vendor bill work |
| E-invoice, Austrian public sector | Missing | ebInterface or UBL, [federal portal](https://www.erechnung.gv.at/erb/en_GB/info_channel_webservice) | Ask whether a pilot dealer invoices public bodies |
| Cash register Austria | First slice in code (fiskaly SIGN AT), live connection missing | Commercial service | Complete it with the [Austrian spec](../Finance/austrian-cash-register.md) |
| Cash register Germany | Receipt number of an external register by hand, standard-tax invoices only | None fits, see [ADR-0057](../../01-ADR/2026-12-24-german-cash-register.md) | ACP becomes the register: fiskaly SIGN DE and DSFinV-K API ([spec](../Finance/german-cash-register.md)); tax adviser review runs in parallel (AUT-4493) |
| E-signature | In code (autosign) | Commercial service | – |
| Warehouse scanner | In code (autoscan) | Partner contract | – |
| Vehicle listings | Exports for mobile.de and willhaben and an AutoScout24 connection in code | npm packages are old or scrapers; use the official interfaces ([mobile.de](https://services.mobile.de/docs/seller-api.html), [AutoScout24](https://listing-creation.api.autoscout24.com/docs)) | Thin own client, needs dealer access |
| Vehicle valuation | Port with test provider | Commercial data only | Contract per dealer |
| Labor times and repair data | Import of own operations | Commercial data only | Contract per dealer |
| Damage estimate | Decided in [ADR-0029](../../01-ADR/2026-10-15-audatex-bms-damage-estimate-import.md) | File format of the vendor | Follow the ADR |
| Parts data and order with wholesalers | Test provider only | TecCom and TecDoc need a contract; [@ediflow/core](https://github.com/ediflow-lib/core) (MIT, young) for EDIFACT | Ask the pilot dealer for its wholesalers |
| Manufacturer: parts, warranty, campaigns, vehicle order | Missing | No public specification found; not searched per brand | **Largest open point.** List brands and contracts first. Partners build the connector of a brand ([contract for parts orders](connector-parts-orders.md)) |
| Calendar (appointments) | Missing | [ical-generator](https://github.com/sebbo2002/ical-generator) (MIT), [tsdav](https://github.com/natelindev/tsdav) (MIT) for sync | Use when staff ask for a calendar feed |
| Common vocabulary | – | [STAR domain model](https://www.starstandard.org/) | Reference for names; licence not verified |

## What Decides Go-Live

An interface is **required** if the dealership cannot work or bill on the first day without it and no manual way exists. For each required interface the project copy records: business owner, contract, direction, leading system, frequency, behaviour on failure, test access, support contact, manual way.

Each interface handles repeated and duplicate messages without a second effect, and can be compared with the partner's list.

## Not Verified

- Manufacturer interfaces per brand, current ordering interface of TecCom, licence of the STAR schemas
- Quality and conformity of the libraries named above

## Linear Tracking

| Field | Value |
|---|---|
| Issues | AUT-4259 |
