---
title: "ADR-0045: Pure Date Values (Document Dates) Are Calendar Days, Never Instants"
date: "2026-12-13"
status: accepted
deciders: "Engineering Team"
tags:
  - adr
  - finance
  - invoices
  - time
---

# ADR-0045: Pure Date Values (Document Dates) Are Calendar Days, Never Instants

## Status

**Accepted — 2026-12-13** (AUT-2165).

## Context

`invoices.date` and `due_date` are timestamps stored as `<day>T12:00:00.000Z`; `credit_notes.date` and `supply_date_from/to` are `@db.Date` columns without a time. For an invoice issued at 08:00 Vienna time the stored value lies after `now()` until 13:00 (winter) or 14:00 (summer). The audit of AUT-2165 checked every query on document dates. None compares a document date with `now()`. Range filters on invoices use a day-exclusive end, an end-of-day bound or the site-local day start in UTC, which all include noon-stamped values.

Findings that were fixed in AUT-2165:

- Workshop KPI report: credit notes were loaded with `lte: <to day at 00:00Z>`, which excluded a credit note dated on the last day of the range. It now uses the same half-open site-local range as the invoices. **Corrected by AUT-3939:** `credit_notes.date` is `@db.Date`, so the database drops the time of a bound value and the site-local range was shifted by one day. A `@db.Date` column is filtered with a half-open range of UTC midnights of the calendar days (`gte: <from>T00:00Z`, `lt: <day after to>T00:00Z`).
- Sales invoice list (`OVERDUE`) and vendor payables: the overdue cut-off used the UTC day of `now`. Between 00:00 and 01:00/02:00 Vienna time an item due yesterday was not yet overdue there while dunning already treated it as overdue. Both now use the Vienna calendar day.

Known and accepted: the vehicle-stock margin report ends its range at `<to>T23:59:59.999Z` (UTC-day based). This includes noon-stamped values and is left as is.

## Decision

1. A document date (invoice, credit note, purchase invoice, supply period, due date) is a **calendar day**. Invoice dates are stored at `12:00:00.000Z` (noon UTC maps to the same calendar day from UTC-11 to UTC+11). The time part carries no meaning. Credit-note dates are `@db.Date` and have no time part.
2. **Never compare a document date with `now()` or any instant.** Derive today's calendar day in the site or tenant time zone (`calendarDateInTimeZone`) and compare days.
3. Range filters on document dates use a half-open day range: `gte: <from>`, `lt: <day after to>`; never `lte: <to day at 00:00Z>` for noon-stamped values. For a `@db.Date` column both bounds are UTC midnights of the calendar days, never site-local instants (the database drops their time, which shifts the range by one day).
4. Overdue checks compare `due_date` with the Vienna calendar day (`viennaMidnightUtc(today)`), as dunning and receivables already do.
5. New code that adds a document-date comparison must keep its `tenant_id` scope and add a test that includes a record dated today.

## Consequences

No data migration and no change to stored values. Regression tests: `workshop-kpi-reports.service.spec.ts` and `workshop-kpi-reports.e2e-spec.ts` (credit-note range covers exactly the queried calendar days), `invoice-list-cursor.spec.ts` and `vendor-payables.service.spec.ts` (overdue cut-off at 00:30 Vienna), and the existing noon-on-last-day case in `accounting-export-period.spec.ts`.
