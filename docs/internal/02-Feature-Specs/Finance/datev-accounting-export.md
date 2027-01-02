---
title: "DATEV Accounting Export"
date: "2026-09-20"
module: "Finance"
status: accepted
linear-project: "https://linear.app/auto-core-platform/project/legal-invoicing-and-accounting-export-e2ee5c7e7695"
linear-milestone: "0 — Spec & ADR; delivery milestone 4"
tags: [feature-spec, finance, accounting, export]
---

# DATEV Accounting Export

## Summary

OWNER/ADMIN users export a complete closed period for one legal entity as a reproducible DATEV Buchungsstapel artifact built from immutable invoice and credit facts. This spec depends on [[legal-invoicing-and-credit-notes]] and [[2026-09-20-legal-invoicing-and-accounting-export|ADR-0023]]. It defines accounting mappings early enough for milestone 1 snapshots; export delivery is milestone 4. It is the approved baseline, not a claim that current ACP data or a generated file already passes DATEV validation.

### Scope

Must-have: explicit per-entity mapping/profile, closed-period preview, complete preflight diagnostics, stable booking rows, exact download replay, tenant/site authorization, and audit trail. Initial enabled profile: DE, EUR, domestic STANDARD VAT with accountant-approved ordinary revenue postings. AT and MARGIN_SCHEME posting recipes are separate activation gates. Until an entity enables the matching gate, an encountered candidate blocks the entire selected export rather than disappearing from it (the DATEV margin switch and the RZL profile are the gates, AUT-369).

Out of scope: purchases/AP, incoming payments, refunds, cash/card registers, partial payments, customer balance management, DATEV API/OAuth/upload, payment reconciliation, foreign currency conversion, e-invoice XML, stock/vehicle cost postings, automated import confirmation, reverse-charge and exempt regimes. This is a sales-document booking export, not a general-ledger trial balance or complete business accounting.

## User Stories

- As an OWNER/ADMIN, I configure each entity's accountant profile and revenue mapping before new invoices are finalized.
- As an accountant-facing operator, I preview a closed date range and see blockers before downloading an incomplete file.
- As an accountant, I receive original invoices and dated commercial credits with frozen accounts, tax treatment and traceable document references.
- As an auditor, I can retrieve the exact file produced by a named user at a specific time, even after mappings change.

### Journey

1. Settings → Finance → Accounting export. Configure legal entity profile, fiscal-year start, adviser/client identifiers, chart/account length, default debtor account and revenue mappings. Save with 750 ms autosave and visible status. Profile starts inactive until its import fixture is approved.
2. Choose one legal entity and `dateFrom`/`dateTo`. Preview resolves authorized sites and returns counts, totals by document kind/rate/account, profile version and all blocking documents visible to the caller. It does not advance fiscal lock or mutate documents.
3. If period is not closed, explain that Finance must close it through the existing separately confirmed lock-date flow. Export never advances the lock automatically.
4. Generate after a valid preview. The server repeats authorization/preflight and rejects stale preview/profile hashes. Persist exact CSV bytes, profile, manifest and checksum in one immutable run. Then offer Download.
5. Run history shows file name, period, document count, left-out count, created time and the creator's display name (never an e-mail or id), and searches by file name. The run detail adds profile, documents, signed gross sum, run ID and checksum. Redownload uses the same bytes. Overlapping runs are labeled clearly; the UI states that the new file holds only what was not delivered yet (AUT-4672).

## Database Impact

### New Tables / Columns

| Table | Column | Type | Nullable | Notes |
|---|---|---|---|---|
| `legal_entity_accounting_profiles` | `id`, `tenant_id`, `legal_entity_id`, `version`, `is_enabled` | UUID / UUID / UUID / Int / Boolean | No | One current row per entity; tenant-safe FK, audit changes; snapshots freeze each used version. |
| Same | `profile_code`, `format_version`, `chart`, `account_length`, `advisor_number`, `client_number`, `fiscal_year_start_month`, `default_debtor_account` | Strings / Ints | Until enabled | Preserve identifiers as strings; profile code `ACP-DATEV-DE-EUR-1`; account/date limits validated against pinned format. |
| Same | `mapping_rules` | JSON | No | Explicit source-category + tax-mode/rate → revenue account + automatic-tax or explicit-BU treatment; initialized empty, not fabricated. |
| `accounting_exports` | `id`, `tenant_id`, `legal_entity_id`, `created_by_user_id`, `createdAt` | UUIDs / timestamp | No | Immutable completed artifact only; actor FK retained. |
| Same | `date_from`, `date_to`, `profile_snapshot`, `document_manifest`, `site_ids` | Date / Date / JSON / JSON / JSON | No | Frozen request, config, invoice/credit IDs + snapshot hashes, scope; manifest sorted. |
| Same | `file_bytes`, `file_sha256`, `byte_length`, `row_count`, `document_count` | Bytes / String / Ints | No | Exact CSV stored in Postgres for bounded slice 1; no new file-storage platform. |
| Same | `idempotency_key`, `request_hash` | Strings | No | Unique tenant/key; same-body retry returns original run. |
| Existing `AuditLog` | export generation/download event payload | Existing JSON | Existing | Actor, entity, range, run ID, checksum; no full invoice/bank/customer payload in logs. |

All new relations carry `tenant_id` and tenant-safe composite FKs. Index runs `(tenant_id,legal_entity_id,createdAt)` and profiles `(tenant_id,legal_entity_id)`. The profile's fiscal-year start must match the existing tenant FinanceSettings in slice 1; differing entity fiscal years require a later scope decision. Existing `FinanceSettings.lock_date` remains tenant-wide.

Mapping keys use stable source category identifiers when available. Explicit keys for labor, manual lines and vehicle margin avoid assuming every billable line has a CatalogItem. Existing `RevenueGroup.account_number` can prefill the settings editor, but **never** acts as a runtime fallback at export. Admin must confirm the entity-specific mapping. A renamed/deleted group does not invalidate already frozen line mappings.

Each committed line's `accounting_snapshot` records profile code/version, source category ID (nullable) and label, revenue account, debtor account, VAT rate/treatment, BU key or automatic-account flag, country and currency. Profile/category resolution happens before issuance using batched tenant-scoped reads. Credits copy this allocation from the original. Incompatible chart/account-length changes require a new effective profile and explicit preview blocker for periods mixing incompatible facts; never remap historical lines silently.

**M1 decision: keep the mapping prerequisite. Milestone 1 cannot ship without accountant-approved mapping fixtures for each enabled invoice profile.** M1 delivers profile configuration, source-category resolution and frozen accounts/tax treatment under AUT-297–299; AUT-307 consumes these in M4. New v2 `accounting_snapshot` is required at issuance, with `ACCOUNTING_MAPPING_INCOMPLETE` for incomplete configuration. `is_enabled` gates only CSV generation: an approved mapping can support issuance while the serializer remains disabled. Margin invoices freeze internal cost/tax facts and approved category allocation even while the DATEV margin posting recipe is disabled. Seller identity/PDF rollout therefore waits for M1 mapping approval, but does not wait for M4 serializer/import implementation.

### Modified Tables

| Table | Change | Migration Required? |
|---|---|---|
| InvoiceItem / Invoice snapshot | Frozen accounting allocations required for v2 issuance, delivered in milestone 1 | Yes; shared with invoicing spec |
| Tenant / LegalEntity / User | Reverse relations to profile and immutable runs | Yes |
| RevenueGroup | Existing label/account remains tenant master data; no export-time joins | No |
| AuditLog | Existing append-only event system reused | Only if implementation needs an event enum addition |

### Deletion Policy Impact

Profile updates are allowed; no delete API after first use. Export artifacts and audit events are immutable with no ordinary deletion endpoint. Retain exact CSV bytes in Postgres within the 20 MiB/10,000-document run bounds; long-term retention/offload is out of scope and requires an approved policy, never an ad-hoc TTL or cleanup job. Planned delete rules are documented in `docs/deletion-policy.md` under ADR-0023.

## Selection, Authorization and Financial Rules

1. Require OWNER/ADMIN and active TenantMember. Resolve every site contributing documents to the entity/range using a named `listAccountingExportSites()` helper and validate active SiteMembership for each. An entity ID or site filter is not authorization. Missing access blocks the entire entity export with 403 `EXPORT_SCOPE_INCOMPLETE`; do not reveal unauthorized IDs, counts or amounts. For slice 1, inactive contributing sites also block until historic access is explicitly designed.
2. Require inclusive date-only range `dateFrom ≤ dateTo`, within one fiscal year, and `dateTo ≤ lock_date`. Null lock or an open date returns 422 `EXPORT_PERIOD_NOT_CLOSED`. A month in closing (`closing_date`, AUT-4900) is still open here: preview only. Read-only export of a locked period is allowed; it does not create a backdated fiscal transaction.
3. Select invoices by frozen invoice date and credits by their own frozen credit date. Include version-2 FINALIZED/ISSUED/PAID invoices and FINALIZED credits. Exclude DRAFT and VOID. A fully credited invoice remains a positive original booking, with separate credit entries at credit dates. Never drop the original because its balance is zero.
4. Any candidate with missing ownership/evidence, legacy CANCELLED status, unsupported profile/tax mode, missing mapping, inconsistent totals or unrepresentable format fields blocks the whole run. An unresolved-ownership legacy invoice in the tenant/range conservatively blocks generation for any entity until remediation; only disclose its details when authorized.
5. No inference of account from current `revenue_group_name`; no recalculation from current tax rates/prices. Do not export payments based on PAID status.
6. Cap one run at **10,000 documents and 20 MiB encoded CSV** for slice 1; return 422 `EXPORT_RANGE_TOO_LARGE` asking for a shorter closed range. Batch queries; no awaited DB query per line. Use a consistent transaction snapshot to build the manifest, and recheck permissions/profile/lock before persisting it. Membership/profile updates racing generation require conflict detection/retry so a revoked caller cannot commit an export.
7. CSV bytes, manifest, profile and creation audit event commit atomically. A serialization/storage failure creates no completed run. The download audit is separate; log that bytes were served, not that DATEV imported them. Reauthorize every run read/download against its saved site set and current tenant membership.

## DATEV File Contract

### Chosen target and verification boundary

Proposed target: **EXTF 700 / data category 21 / Buchungsstapel format 13**, named `ACP-DATEV-DE-EUR-1`. AUT-307 must pin the official field-order/schema revision and validate it with the accountant's importer. The official [DATEV format portal](https://developer.datev.de/portal/de/dtvf) could not be fetched on 2026-09-20; this approved spec does not certify the version or reproduce an unverified column count. An older indexed DATEV PDF also returned 404. The format description was read later, see “Format evidence” (AUT-4864). Acquiring the authoritative format and an import fixture is a release prerequisite, not permission to guess a positional schema.

Proposed serialization rules to confirm against that pinned schema: semicolon-separated CSV, CRLF, Windows-1252 without BOM, decimal comma with two money places/no thousands separator, quoted text with doubled embedded quotes, and exactly the official header/data column count including empty optional fields. Reject unencodable characters and overlength document/account references with field-specific errors; never truncate identifiers silently. Treat CSV as an import artifact, not an Excel formula document; free text must reject formula-leading control content and normalize CR/LF without changing fiscal identifiers.

### Header and row mapping

Produce one EXTF administration header, the complete official column-name row and complete positional data rows. The following is ACP's semantic mapping, **not** a shortened CSV layout:

| DATEV field | ACP source / rule |
|---|---|
| Format identifiers | Pinned EXTF/Buchungsstapel version constants |
| Created timestamp / producer | Frozen run creation time (UTC) with 17 digits, `YYYYMMDDHHMMSSFFF`; `Herkunft` is `"AC"`, at most two characters, DATEV replaces it on import (AUT-4864) |
| Bezeichnung | `ACP 2026-10` for a full month, `ACP 20261001-20261015` for any other range; never cut off (AUT-4864) |
| Beraternummer / Mandantennummer | Frozen entity export profile |
| WJ-Beginn / Sachkontenlänge | Fiscal-year start containing selected range / profile account length |
| Datum von / Datum bis / Währung | Frozen range / EUR |
| Festschreibung | 0 (unfixed import batch) in header field 21 and in field 114 of every row, because DATEV locks a batch with an empty row field automatically (AUT-4864); subject to accountant fixture; ACP fiscal close does not assert a DATEV posting was fixed |
| Umsatz (ohne Soll/Haben-Kz) | Positive frozen **gross** amount for an ordinary taxed revenue line |
| Soll/Haben-Kennzeichen | `S` for original invoice debit to debtor; `H` for credit to same debtor |
| Konto | Frozen debtor account; slice 1 uses accountant-approved collective debtor, not an invented per-customer ledger |
| Gegenkonto | Frozen revenue account |
| BU-Schlüssel | Frozen explicit key when mapping uses manual tax handling; empty for approved automatic-tax account; never both mechanisms. Written in quotes, not padded to four digits; a key the file cannot carry (`;`, quotes, leading `= + - @`) blocks its document in the preview (AUT-4864) |
| Belegdatum | Frozen document date in required DATEV representation, interpreted in header fiscal year (incoming documents: see “Date of Supply and Tax Period”, AUT-4613) |
| Belegfeld 1 | This invoice/credit's own number, at most 36 characters of `A-Z a-z 0-9 $ & % * + - /` (umlauts transliterated, others `-`); a shortened number ends in a hash of the full number (`datev-belegfeld.ts`) |
| Belegfeld 2 | Left empty in slice 1; do not misuse a due-date-sensitive field for original reference |
| Buchungstext | Bounded deterministic document reference; credits include original invoice number; verbose labels remain in manifest |
| Generalumkehr | Unset; credit polarity alone reverses posting; no double reversal |
| Other fields | Empty only where official profile permits; no arbitrary values |

One row per frozen line allocation (margin lines book two rows; see the margin recipe below); do not merge separate documents. Sort by document fiscal date, document kind, number, UUID and stable original line ID. Omit zero-gross lines from booking rows but retain them in the manifest and counts. No separate VAT booking row when the selected DATEV tax treatment already generates tax. Validate import VAT against frozen tax buckets; if the importer rounds differently, block profile activation until the posting recipe reproduces ACP totals exactly.

Example acceptance fixture: an invoice with two allocated lines `(net 100.00, tax 19.00, gross 119.00)` and `(net 50.00, tax 3.50, gross 53.50)` produces two positive gross rows with `S`, each using its approved rate-specific mapping. A credit of the first full line produces `119,00` with `H`, its CN number and original RE reference. Signed gross totals are `172.50 − 119.00 = 53.50`; tax reconciliation is `22.50 − 19.00 = 3.50`. The specific account/BU values must come from the approved profile fixture, not sample production defaults.

MARGIN_SCHEME requires a separately reviewed multi-posting recipe using the frozen cost/margin facts; a gross sale booked as ordinary VAT revenue is forbidden. Its presence in the first DE ordinary-VAT profile returns `UNSUPPORTED_EXPORT_TAX_MODE` while the entity's margin switch is off, with no partial CSV. With the switch on (AUT-369, best-effort), each margin line books two rows: the net sale to the mapped revenue account and the frozen margin VAT to the entity's margin VAT account. A margin document holds one vehicle line, optionally with one negative trade-in line (AUT-4361). The trade-in line books one row against the debtor on `serializerParams.marginScheme.tradeInAccount`, on the opposite side of the vehicle rows, so the postings sum to the amount due. It is the only export posting of the trade-in value: `VehiclePurchase` records are not exported. Without the account the document blocks with `TRADE_IN_ACCOUNT_MISSING`. A deducted down payment is no trade-in: the final invoice and its credit note both book it on the revenue account of the line, without margin VAT (AUT-3338, AUT-4882). The reversal of a credit note that is already in a file takes the down payment back from the account that file names, because files written before AUT-4882 hold it on the trade-in account. A standard-VAT invoice with a trade-in (AUT-4507) books its lines as usual plus the same single untaxed trade-in row, with or without the margin switch; RZL and BMD block it. AT likewise requires an approved target-import profile, not just changing the currency/country label.

### Format evidence (AUT-4864)

Read on 2026-12-30 and again on 2026-12-31. Source: the pages [Header](https://developer.datev.de/de/file-formats/details/datev-format/format-description/header) and [Buchungsstapel](https://developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch) on developer.datev.de, opened in a browser. New runs follow them in these fields:

| Field | DATEV describes | ACP writes |
|---|---|---|
| Header 6 `Erzeugt am` | `YYYYMMDDHHMMSSFFF` | 17 digits, UTC |
| Header 8 `Herkunft` | `^["]\w{0,2}["]$` | `"AC"` |
| Header 17 `Bezeichnung` | `^["][\w.-/ ]{0,30}["]$` | `"ACP 2026-10"` or `"ACP 20261001-20261015"` |
| Header 21 `Festschreibung` | `^(0\|1)$` | `0` |
| Row 9 `BU-Schlüssel` | `^(["]\d{4}["])$` | the key in quotes, not padded; an empty key stays empty |
| Row 114 `Festschreibung` | `^(0\|1)$`; empty is locked automatically | `0` |

`datev-serializer.golden.spec.ts` checks the header fields ACP fills against DATEV's expressions, next to the hashes. Runs created before AUT-4864 keep their stored bytes; a download never writes the file anew. An import into DATEV has not been tried (AUT-4273). It must settle:

- whether a BU key needs four digits;
- whether the hyphen in `Bezeichnung` is accepted: taken literally, `.-/` in the expression is a range without the hyphen;
- whether the fields ACP leaves empty without quotes are accepted: header 9, 10, 18, 24, 27, 30 and 31 are described with quotes, header 20 as `0` or a purpose number.

### Replay, duplicates and empty periods

Same idempotency key + same canonical request returns the same run ID and exact bytes; changed request returns 409. Redownload does not regenerate a timestamp/header. A new explicit run for an overlapping period is permitted only after preview shows overlap and request sets `acknowledgeOverlap=true`; it receives a new run ID and creation audit and holds only what is in no earlier run (see “Delivered once and taken back”).

Empty valid period: preview shows 0 documents/rows, generation returns 422 `EXPORT_EMPTY_PERIOD`; no artifact or misleading success. A document with all-zero bookings is retained in preview; a range producing zero rows follows the same empty behavior.

## API Contract Changes

### New Endpoints

| Method | Route | Request Body | Response | Auth |
|---|---|---|---|---|
| GET / PATCH | `/api/legal-entities/:id/accounting-profile` | PATCH editable profile fields + `expectedVersion` | Profile/version/readiness | OWNER/ADMIN, tenant-scoped |
| POST | `/api/finance/accounting-exports/preview` | `{legalEntityId,dateFrom,dateTo}` | counts, signed totals by account/rate, profileVersion, previewHash, blockers, overlap run summaries | OWNER/ADMIN + complete authorized scope |
| POST | `/api/finance/accounting-exports` | Preview request + `{previewHash,profileVersion,idempotencyKey,acknowledgeOverlap}` | 201 `{id,filename,sha256,documentCount,rowCount,createdAt}` | Same, revalidated |
| GET | `/api/finance/accounting-exports` | Query page/limit/search/sort/entity | `{data,meta}`; only fully authorized runs | Same |
| GET | `/api/finance/accounting-exports/:id` | — | Metadata and authorized manifest, no raw bytes | Same |
| GET | `/api/finance/accounting-exports/:id/download` | — | Binary CSV, attachment filename, no-store, checksum metadata | Same |

Preview errors return 200 with authorized business blockers when scope is valid; auth/syntax errors use 403/404/400. Generation with stale preview/profile returns 409 `EXPORT_PREVIEW_STALE`; invalid closed-period/content/profile requirements return 422. Foreign-tenant resource IDs return 404. Incomplete site access returns a generic 403. Downloads never embed permanent publicly accessible links.

`previewHash` covers range, profile version, sorted candidate IDs/snapshot hashes, and included site set. The server always recomputes it; a hash is not an authorization credential. Filename: `EXTF_<entity-id>_<from>_<to>_<run-id>.csv`, using server-controlled identifiers.

### Modified Endpoints

No existing endpoint is replaced. Legal invoice DTO/snapshot changes are owned by the companion spec. Add the export panel to existing Finance settings navigation. Do not change lock-date semantics as a side effect of export.

### OpenAPI Regeneration

- [ ] `npm --prefix apps/core-api run openapi:generate`
- [ ] `npm --prefix apps/core-web run api:types:generate`
- [ ] Commit both generated artifacts and run frontend `api:types:check` during implementation.

## UX Compliance

- [ ] Page title/subtitle uses standard typography; Preview/Generate/Download actions top-right; selected entity and period context top-left.
- [ ] Profile forms autosave at 750 ms with Saving/Saved/Error; generation waits for successful save. Isolated text edits use InlineEdit.
- [ ] Run history uses shared DataTable, global search over visible entity/period/actor/run fields, sortable columns, row-click details and consistent widths.
- [ ] Runs are completed immutable records; no artificial job status enum and no Delete context menu. If a readiness/status chip is shown, use StatusBadge.
- [ ] Preview lists all visible blockers and actionable settings links; never offers “export valid rows only”. Unauthorized scope receives no leaked totals.
- [ ] Overlap confirmation explains duplicate import risk; no promise that ACP knows DATEV import state.

### Real-Time Sync

No dashboard entity broadcast for AccountingExport in slice 1: it contains multi-site financial metadata and has no operational dashboard effect. Invalidate `accountingExportKeys` after local mutations; refresh history on focus. Profile changes invalidate authorized settings and stale previews by version. Never publish multi-site manifests into a single site or broad tenant room.

## Component Design

| Component | Location | Purpose |
|---|---|---|
| AccountingExportSettingsTab (new) | `apps/core-web/src/components/settings/AccountingExportSettingsTab.tsx` | Profile, preview and immutable history |
| SettingsPage (modify) | `apps/core-web/src/pages/SettingsPage.tsx` | OWNER/ADMIN entry point |
| Export hooks (new) | `apps/core-web/src/api/useAccountingExports.ts` | Generated contracts, shared key factory, download errors |
| Export service/controller (new) | `apps/core-api/src/finance/accounting-export/` | Scope, closed-period checks, manifest, audit and replay |
| DATEV serializer (new) | Same feature directory | Pure deterministic mapping from frozen facts to pinned CSV profile |

## Impact Analysis

| Dimension | Required treatment |
|---|---|
| Database | Profile + immutable bounded binary artifact; no payment/ledger tables |
| State machines | No invoice mutations; profiles have versions, runs appear only after successful atomic generation |
| Deletion | No ordinary run/profile deletion after use; immutable audit |
| Realtime | Explicit local refetch; no multi-site financial broadcast |
| API | New profile/export routes with generated contracts |
| Inventory | None; no stock/cost side effects |
| Finance | Closed range read only; frozen mappings; tax/import reconciliation gate |
| Security/UX | Role plus complete site scope; actionable preflight; repeat-download integrity |

## Testing Plan and Acceptance

### Backend E2E / serializer

- [ ] EX-01: two entities in one tenant export separately; wrong tenant returns 404; non-admin denied; admin missing one contributing site membership receives no partial run or leaked total.
- [ ] EX-02: inclusive range/end exactly at lock works; open/null-lock/cross-fiscal-year/reversed range fails. Credits dated later than original appear only in their own period.
- [ ] EX-03: FINALIZED/ISSUED/PAID invoices and FINALIZED credits included; drafts/void excluded; zero remaining balance never removes original booking.
- [ ] EX-04: seller/group/account edits and group deletion after issuance do not change frozen bookings. Unmapped/legacy/CANCELLED/AT/margin candidates block the initial profile with clear reasons. AT and margin candidates stop blocking only when their matching profile is enabled for the entity (AUT-369).
- [ ] EX-05: approved accountant fixture imports successfully into the specified DATEV target; importer net/tax/gross/account totals equal the frozen ACP facts for mixed rates, discounts, full/partial credits and last-cent allocation.
- [ ] EX-06: full official column order/count, semicolon quoting, decimal comma, CRLF, chosen encoding, lengths and invalid characters tested; no silent truncation or additional tax booking.
- [ ] EX-07: same-key replay and repeated download are byte-identical with matching SHA-256 after profile edits; changed-key payload conflict and overlap acknowledgement behave as specified.
- [ ] EX-08: failed serialization/audit/database write leaves no completed artifact; empty and oversized periods return specified errors.
- [ ] EX-09: revocation/deactivation/profile change racing generation or download cannot leak a file; stale preview requires a new preview. Missing historic ownership blocks without guessed seller scope.
- [ ] EX-10: changing invoice status to PAID adds no payment row. Export creates no fiscal/stock mutations and no new invoice number.

### Frontend

- [ ] Browser flow: configure, preview, see blocker, resolve supported setting, re-preview, generate/download, compare checksum, inspect run history.
- [ ] Non-admin navigation hidden and direct API denied; overlap warning, empty period and autosave failure states are accessible and actionable.
- [ ] Visual QA confirms table/action placement and long blocker messages; downloading a failed response does not save JSON as a `.csv` file.

## Open Questions / Approval Record

The following decisions answer the PR review and define the revised baseline.

**Product owner acceptance:** 2026-09-20 — Dejan Dosenovic (Product Owner) accepted this spec and [[2026-09-20-legal-invoicing-and-accounting-export|ADR-0023]] as the AUT-296 Milestone 0 implementation baseline.

| Decision | Selected answer / gate |
|---|---|
| M1 mapping prerequisite | Keep strict coupling: M1 cannot ship without accountant-approved mapping fixtures. Profile configuration and immutable allocations ship in M1; export activation stays in M4. |
| M4 completion scope | DE/EUR domestic STANDARD export first. M4 can complete for this profile once its acceptance checks pass; AT and margin posting profiles are follow-ons, not conditions for that milestone. Any selected period containing them still blocks as a whole, unless the matching profile is enabled for the entity: the DATEV margin switch lifts DE margin documents (AUT-369, best-effort, default off), and the RZL or BMD profile lifts AT STANDARD documents only (env release gates, default off; AT margin documents stay blocked). See the ADR-0023 deferral log for the open accountant gates. |
| Historic site access | Require complete active-site membership coverage. Inactive contributing sites block slice-1 export; historic-access policy is a separate follow-on, not an implicit administrator bypass. |
| DATEV target and postings | Retain proposed EXTF 700/Buchungsstapel 13, collective debtor, explicit-BU or automatic-tax mapping, and unfixed batch flag. Accountant approval and the official schema/import fixture remain mandatory before enabling the profile. |
| Tracking | AUT-307 owns backend export; AUT-305 owns UI/audit. Duplicate cleanup is complete; no parallel backend issue remains in the delivery baseline. |

Accountant release evidence must identify the reviewer/date, official schema revision, target importer/version, approved account/BU/debtor settings and a successful import with matching net/tax/gross totals. Until that evidence exists, `is_enabled=false`; no claim of compatibility or sign-off is made by this accepted baseline.

### Milestone 0 handoff

- [x] Product owner accepts ADR-0023 and both feature specs; record decisions above. **2026-09-20 — Dejan Dosenovic (Product Owner).**
- [x] Documents merged and status changed to accepted/approved with decision date ([PR #559](https://github.com/vandean25/auto-core-platform/pull/559)).
- [x] Linear project Next section updated to the AUT-296 approved handoff with repository link (2026-09-20).
- [x] AUT-296 verified complete in Linear; Milestone 0 — Spec & ADR closed after acceptance/merge.

## Delivered once and taken back (AUT-4672)

Applies to DATEV, RZL and BMD (ADR-0058 “Everything is delivered once”).

- A file holds only what no earlier run of the legal entity delivered. The record is the run's `document_manifest`, so runs made before this rule count as delivered.
- A supplier bill line that names a received car purchase is written on the vehicle stock account instead of an expense account, and the purchase itself is left out (AUT-4881, rules in `../Purchase/procurement-and-purchasing.md`).
- A change after delivery is a counter booking plus the new booking. A cancelled invoice or supplier bill that was delivered gets a counter booking with the same amounts on the opposite side (manifest id `<id>:reversal`). Issued documents are otherwise frozen: an invoice is corrected by a credit note and a new invoice, a supplier bill by cancelling it and entering it again.
- A counter booking mirrors the delivered file (AUT-4888, `accounting-export-mirror.ts`): same accounts, tax key and amounts on the opposite side, whatever the export profile or the supplier's account says today. This holds for cancelled invoices and supplier bills, counter-entries of delivered supplier bills, cancelled car purchases and offsets, and reversals of customer credit notes. The document is built with the profile snapshot of its run; accounts and tax keys are read from the stored file, so runs made before this rule are mirrored too. A file names no document id: rows are matched by document number, booking text and amount, and by the supplier's account when two suppliers use the same number.
- A car purchase takes back its current price on the delivered accounts, because a value agreed anew has a booking of its own (AUT-4602).
- When the rows are not clearly found, or the run has another file format, the counter booking uses today's settings and the preview names it (`counterBookingsOnCurrentSettings`). The same goes for a trade-in return (AUT-4883) whose row is not in the file.
- Known limits: undone cash discount and small-amount write-offs, counter entries of preparation costs, of costs of sale and of bill differences of a car purchase still use today's accounts. A value correction of a trade-in uses the trade-in account of its own day, the return takes the whole rest from the account in the invoice's file.
- Generating takes the finance settings lock and checks the delivered set again; a parallel run that wrote the same booking answers `EXPORT_PREVIEW_STALE`.
- `POST /api/finance/accounting-exports/:id/withdraw` (`reason`: `NOT_IMPORTED` or `DELETED_AT_TAX_ADVISER`; OWNER, ADMIN, ACCOUNTING with complete site scope) takes a run back: everything of the run counts as not delivered. Run, file and download stay unchanged and are marked. The action is audited.
- A later run that holds a correction for a document of the run must be taken back first (`EXPORT_WITHDRAW_LATER_RUN_FIRST`).
- Known limit: a down-payment receipt that was already delivered is not booked again when a credit note dated into a reopened period before the receipt day would change its amount.

## Supplier numbers the file cannot carry (AUT-4884)

A supplier's number is given from outside, so it never blocks a period. ACP stores and shows it as printed. In the rows of supplier bills, their counter-entries, supplier credits and vehicle bookings, the document number and booking text are rewritten only when the file cannot carry them (`accounting-export-supplier-numbers.ts`):

- A character the file cannot carry (`;`, `"`, line breaks, characters outside Windows-1252) is transliterated like in `Belegfeld 1`, otherwise it becomes `-`.
- A leading `=`, `+`, `-` or `@` is dropped, because it reads like a formula. If nothing is left, the hash of `Belegfeld 1` stands for the number.

The preview returns `rewrittenNumbers` (number and number in the file) and shows them as a hint. Two numbers that differ only in such a character look the same in the file. RZL uses the same rule.

## Date of Supply and Tax Period (AUT-4535)

Germany taxes a supply in its month, not in the month of the invoice. The switch `serializerParams.datev.writeSupplyPeriod` of the legal entity's export profile is **off by default**; while it is off the file does not change. The settings screen says "Mit dem Steuerbüro abstimmen", and the readiness check of a German legal entity shows a hint while the switch is off. The hint blocks nothing.

When it is on, every row of an invoice, credit note and credit-note reversal that has a frozen date of supply carries both fields, also when supply and invoice are the same day. Apart from the incoming documents below, no other kind carries them.

**Incoming bills and supplier credits with their own posting date (AUT-4613).** The export period is that of the posting date. DATEV has no booking-date column in this file: `Belegdatum` stays the bill or credit date and decides the DATEV period. With the switch on, a document posted in another month than its date also carries field 115 = document date (assumed to stand for the date of supply) and field 116 = posting date. With the switch off the file does not say that it was posted later. Exception: a document dated before the fiscal year of the batch is written with the posting date as `Belegdatum`, because `TTMM` has no year. Open for the tax adviser and a test import (AUT-4493): both rules, and whether DATEV accepts a `Belegdatum` before the header range.

| Document | Field 115 `Leistungsdatum` | Field 116 `Datum Zuord. Steuerperiode` |
|---|---|---|
| Invoice | `supply_date_to` of the snapshot (a range counts with its last day) | the same day |
| Credit note | the frozen date of supply of the original invoice | date of the credit note |
| Credit-note reversal | the frozen date of supply of the original invoice | date of the reversal |

Both use `TTMMJJJJ`. A later reduction is taxed in the period in which it happens ([§ 17 (1) UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html)), so a credit note is not moved back into the month of supply.

**Format evidence, read 2026-12-25.** The official [DATEV format description](https://developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch) could not be opened directly from the build environment. Web search extracts of that page state: field 115 and 116 use `TTMMJJJJ`, field 116 must be filled when field 115 is imported, and the use of the date of supply must be agreed with the tax adviser. A DATEV community post reports that field 115 alone is accepted. ACP writes both or neither, which satisfies either reading.

**Open for a person** (test import, AUT-4493):

- Read the field table of the official description and import one file with a December supply and a January invoice.
- Check whether DATEV accepts a date of supply outside the period of the booking batch, and a date of supply after the invoice date (DATEV help document 1027399 assumes that the invoice is not dated before the supply).
- Confirm the tax period of credit notes, above all of a cancellation that only corrects a wrong invoice.

## Bad Debts (AUT-4237)

Applies to DATEV, RZL and BMD (`accounting-export-bad-debt.ts`).

- A written-off receivable credits the customer account twice: the net amount against `serializerParams.badDebtLossAccount`, the VAT of each rate against its own account in `serializerParams.badDebtTaxAccounts` (`vat20`, `vat19`, `vat13`, `vat10`, `vat7`, and `margin` for margin VAT). Neither row carries a tax key, so the account is what separates the rates. A 0 % line has the loss row only; a margin-scheme line has the loss net of margin VAT, and the margin VAT. No account has a default; a missing one, also for a single rate, blocks the entry (`ACCOUNTING_MAPPING_INCOMPLETE`). A counter booking takes the accounts of the delivered file. The profile form asks AT for 20, 13 and 10 % and DE for 19, 7 % and margin VAT (margin documents are only exported to DATEV).
- The booking text names the rate (`Marge` for margin VAT) and the month of uncollectability (`Forderungsverlust RE-1 20% USt 03/2026`). With `datev.writeSupplyPeriod` on, field 116 holds the day of uncollectability.
- A counter booking (`Storno ...`) is dated with the undo and mirrors the delivered file on the opposite side (AUT-4888).
- Money received later is the opposite booking in the payment month (`Zahlungseingang ausgebucht RE-1 20%`). A run with a write-off cannot be taken back while a later run holds its counter booking or money received on it.
- Dunning fees are not exported, because ACP never books them as a receivable.

## Valued Stock Corrections (Bestandsveränderung, AUT-1049)

- **Candidate selection**: `InventoryTransaction` rows of type `ADJUSTMENT` with a non-null `cost_basis` (unit value) within the legal entity (via `location.site.legal_entity_id`) and period (`posting_date` of a stocktake difference, else `createdAt`; period and Belegdatum are Europe/Vienna calendar days, AUT-2895). An adjustment already in a run that was not taken back is not written again (AUT-4672). Unvalued historic adjustments (`cost_basis = null`) are omitted and never exported as zero.
- **Amount & polarity**: Exported amount is the signed extended value (`quantity × cost_basis`) rounded to 2 decimals (`ROUND_HALF_UP`), emitted as unsigned `gross` with polarity `S` (plus correction) or `H` (minus correction).
- **Tax & account mapping**: No fixed tax code (`BU-Schlüssel` stays empty). `serializerParams.stockAdjustmentAccount` is unmapped by default so the workshop sets the Bestandsveränderung account with its Steuerberater; exports still succeed when unmapped.
- **Stocktake differences (AUT-4893)**: booked on the posting date chosen when the count is posted, with the count date in the text (`Inventur per 31.12.2026`). A difference posted into a month that was exported but is not locked comes with the next export of that month. Rows from before AUT-4893 keep day and text. A reversal is booked on its own day.
- **Reversals**: Both the original adjustment and its Gegenbuchung are exported with reversal pointers in `Buchungstext` (`rev:<id>` / `revBy:<id>`).

## Customer Payments (AUT-4531)

Bank transfers (`CUSTOMER_PAYMENT`), credit refunds (`CUSTOMER_REFUND`) and credit offsets (`CUSTOMER_OFFSET`) are booked against the frozen debtor account of the invoice, with the invoice number as reference. A reversal is its own counter entry; booking and reversal are each written once. An offset is two rows against a clearing account, so both invoice numbers appear. Cash and card belong to the register closing and are not read.

Profile parameters: `customerPaymentSource` (`ACP` or `BANK_STATEMENT`, no default), `customerPaymentAccount` (bank or transit account, needed for `ACP`), `customerOffsetAccount`. With `BANK_STATEMENT` payments and refunds are left out; offsets are still exported. A period with such events blocks until the source and the needed account are set.

A booking belongs to its value day. If a run had already written that day when the payment was recorded, it belongs to the day of recording. A run taken back before the recording does not count (AUT-4672). Taking it back afterwards does not move the booking day, so money of a later file is not written a second time. `payments.export_booked_account` keeps the account written, and a counter entry uses it whatever the profile says later. A payment on an invoice without a debtor account that cannot be repaired is left out (`LEGACY_DOCUMENT_UNSUPPORTED`); if lines can still get an account, the readiness row offers that repair.

## References

- [[legal-invoicing-and-credit-notes]]; [[2026-09-20-legal-invoicing-and-accounting-export]]; [[2026-04-12-fiscal-lock-date]]; [[2026-04-12-invoice-snapshotting]]; [[2026-08-31-site-operational-scope]].
- [Official DATEV format portal](https://developer.datev.de/portal/de/dtvf), inaccessible during 2026-09-20 review; the format description was read on 2026-12-30 (see “Format evidence”, AUT-4864). An import remains unverified and gated.
- Source: `apps/core-api/prisma/schema.prisma` (`RevenueGroup.account_number`, `InvoiceItem.revenue_group_name`, `FinanceSettings`); `apps/core-api/src/invoices/invoice-snapshot.ts`; `apps/core-api/src/finance/finance.controller.ts`; `apps/core-web/src/pages/SettingsPage.tsx`.

## Linear Tracking

| Field | Value |
|---|---|
| Project | [Legal Invoicing & Accounting Export](https://linear.app/auto-core-platform/project/legal-invoicing-and-accounting-export-e2ee5c7e7695) |
| Milestone | 0 review gate; delivery 4 — Accounting export (DATEV) |
| Issues | [AUT-296](https://linear.app/auto-core-platform/issue/AUT-296), [AUT-307](https://linear.app/auto-core-platform/issue/AUT-307), [AUT-305](https://linear.app/auto-core-platform/issue/AUT-305) |
