---
title: "ADR-0051: Invoice Number Series and Fiscal Lock Date per Legal Entity"
date: "2026-12-14"
status: accepted
deciders: "Engineering Team"
tags:
  - adr
  - finance
  - invoicing
  - fiscal-lock
---

# ADR-0051: Invoice Number Series and Fiscal Lock Date per Legal Entity

## Status

**Accepted — 2026-12-14** (AUT-1651). Tax confirmation of the numbering rule is tracked as a human follow-up in the PR (not a blocker for the engineering decision).

## Context

A tenant (dealer group) can hold several legal entities (GmbHs). The invoice prefix, the next number (`invoice_sequences`, unique on `(tenant_id, year)`) and the fiscal lock date (`finance_settings`) were stored once per tenant. Invoices of both GmbHs ran through one series, so each GmbH had gaps in its own sequence, and closing the month of one GmbH locked the other. Each legal entity is a separate entrepreneur and issues its own invoices.

## Decision

- Prefix, next number and lock date are stored **per legal entity** in `legal_entity_finance_settings` (unique on `(tenant_id, legal_entity_id)`); counters in `invoice_sequences` are keyed by `(tenant_id, legal_entity_id, year)`.
- Invoice numbers stay unique per tenant (`invoices` unique `(tenant_id, invoice_number)`), so **prefixes must differ between legal entities** (unique `(tenant_id, invoice_prefix)`, error `INVOICE_PREFIX_IN_USE`). A new entity gets the next free default prefix `RE2-{YYYY}-`, `RE3-{YYYY}-`, … and the user can change it.
- A prefix or next number that would run into an issued invoice number of the tenant is rejected on save and on issuance with `INVOICE_NUMBER_ALREADY_USED`, naming the next free number (AUT-3468).
- The legal entity of an invoice number is the one of the issuing site (explicit entity first, then site, then the tenant's oldest entity).
- The fiscal lock applies to the legal entity of the document (`lockFinanceSettingsAndAssertOpen(…, legalEntityId)`; site-based callers resolve it from the active site).
- `GET/PATCH /api/finance/settings` accept `legal_entity_id`; the response carries `legal_entity_id` and the active `legal_entities` for the picker. The picker on `/settings/finance` is hidden for one entity.
- **Migration:** the oldest legal entity of each tenant takes over today's tenant-wide prefix, next number, lock date and existing counters unchanged; further entities start with their own prefix and counter 1. For that primary entity the tenant-wide columns in `finance_settings` stay mirrored, so single-entity tenants see no change.
- **Fiscal year start:** the accounting profile per legal entity is the one place for it; the finance tab never showed `finance_settings.fiscal_year_start_month`, which stays a tenant-wide default used by nothing else on this page (no behaviour change here).

## Consequences

- Each GmbH gets a gap-free series; a lock date set for one GmbH no longer blocks the other.
- Other number circles in `finance_settings` (SO, WO, VP, VS, TR) stay tenant-wide (see AUT-1631); out of scope.
- The delivery notes of the counter handover (AUT-4530) follow the same rule: prefix `LS-{YYYY}-` (`LS2-`, `LS3-` for further entities) in `legal_entity_finance_settings`, counter per legal entity and year in `sales_delivery_sequences`.
- Callers that only know the tenant (no site, no document) fall back to the primary entity's mirrored lock date.
