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

`invoices.date`, `supply_date_from/to` and `due_date` are stored as `<day>T12:00:00.000Z`. For an invoice issued at 08:00 Vienna time the stored value lies after `now()` until 13:00 (winter) or 14:00 (summer). The audit of AUT-2165 checked every query on document dates (reports, KPIs, dunning, receivables, accounting export, lists): none compares a document date with `now()` or with an instant. Range filters use either a day-exclusive end (`lt` next day), an end-of-day bound, or the site-local day start in UTC. Noon UTC therefore always lands inside the intended Vienna day.

## Decision

1. A document date (invoice, credit note, purchase invoice, supply period, due date) is a **calendar day**. It is stored at `12:00:00.000Z` for invoices (noon UTC maps to the same calendar day from UTC-11 to UTC+11) and `00:00:00.000Z` for credit notes. The time part carries no meaning.
2. **Never compare a document date with `now()` or any instant.** Derive today's calendar day in the site or tenant time zone (`calendarDateInTimeZone`) and compare days.
3. Range filters on document dates use a half-open day range: `gte: <from day start>`, `lt: <day after to>`; never `lte: <to day at 00:00Z>` for noon-stamped values.
4. Overdue checks compare `due_date` with the Vienna calendar day (`viennaMidnightUtc(today)`), as dunning and receivables already do.
5. New code that adds a document-date comparison must keep its `tenant_id` scope and add a test that includes a record dated today.

## Consequences

No data migration and no change to stored values. The invoice-date rule is covered by `accounting-export-period.spec.ts` (noon-stamped invoice of today at 08:00 Vienna falls in the export and report ranges).
