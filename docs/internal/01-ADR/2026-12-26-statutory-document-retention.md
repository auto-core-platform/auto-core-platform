---
title: "ADR-0059: Statutory Retention Depends on Country and Document Type"
date: "2026-12-26"
status: accepted
deciders: "Claude from AUT-4346; tax adviser review pending"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - finance
  - retention
  - legacy-import
---

# ADR-0059: Statutory Retention Depends on Country and Document Type

## Status

**Accepted** with AUT-4346. Own research at the official source, not checked by a tax adviser. Amended with AUT-4909 (signed repair orders).

## Context

Imported documents were all stored with "document year + 7", the Austrian period. German companies need other periods. The bucket lifecycle rule also deleted archived PDFs after 2555 days.

## Sources

Checked at [gesetze-im-internet.de](https://www.gesetze-im-internet.de) on 2026-12-23:

- [§ 147 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html): (3) books, inventories and annual accounts 10 years, booking vouchers 8, business letters and other documents 6. (4) The period starts at the end of the calendar year in which the document was created. (3) It does not end while the document matters for a tax whose assessment period is open. Delivery notes that are not booking vouchers end when the invoice is received or sent.
- [§ 14b (1) UStG](https://www.gesetze-im-internet.de/ustg_1980/__14b.html): issued and received invoices 8 years.
- Art. 97 § 19a EGAO: the 8 years apply to every voucher whose period had not ended under the version valid until 31 Dec 2024. Banks, insurers and securities institutions have their own rule, which ACP's users are not.
- AT: 7 years (§ 132 BAO, § 212 UGB).

## Decision

1. One place: `apps/core-api/src/common/retention/statutory-retention.ts`. The result is 31 December of the document year plus the period.

| Category | AT | DE |
| --- | --- | --- |
| Books and annual accounts | 7 | 10 |
| Booking voucher | 7 | 8 |
| Business letter | 7 | 6 |

2. The country is that of the document's legal entity. Without one, the longest period of both countries applies.
3. Invoices, credit memos and open items are booking vouchers. Service orders, quotes, warranty claims, service contracts, tyre orders, history summaries and signed repair orders (`WorkshopRepairOrder`, AUT-4909) are business letters. So a German imported order is now kept 6 years instead of 7.
4. Sent estimates of an invoiced order are kept like a booking voucher. Dunning notices too.
5. The stored date is the earliest end. Nothing may be deleted automatically because of it.
6. Migration `20270102130000_aut4346_retention_by_country` recalculates imported documents and invoiced estimate versions.

## Readers of `retain_until`

| Records | What depends on the date |
| --- | --- |
| Imported documents | Shown only. No delete job. |
| Estimate versions | The signature evidence job deletes evidence after the date. The migration and the invoicing step set DE to 8 years. |
| Dunning notices | Database triggers block deletion before the date. No delete job. |
| Signed repair orders | Set when signed (tablet, or upload of the signed paper), counted from that day in the site's time zone with the country of the site's legal entity. Stored and in the Art. 15 report only. No delete job; a customer erasure keeps them. |
| Consents, privacy receipts, customer notes, loaner driver records | Privacy periods of their own, not statutory document retention. Unchanged. |

## Storage of archived PDFs

- No lifecycle rule deletes archived documents by age. `gcs:lifecycle` now only moves objects to Coldline and expires the ephemeral weekly reports. A bucket that already has the old rule keeps it until the script runs again.
- A bucket retention lock (AUT-371, set by a person) must cover the longest period: 10 years after the end of the creation year, so at least 11 years from any creation day. A lock on the whole bucket also blocks the application's own deletions (signature evidence, paper scans, brand assets), so AUT-371 has to plan for that.

## Consequences

Storage grows because nothing expires by age. Removing documents needs an audited job that checks legal holds and open assessment periods.
