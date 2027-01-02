---
title: "Legacy DMS CSV import"
date: "2026-10-02"
module: "Platform"
status: implemented
status-note: "wizard is on main, the full migration scope of ADR-0031 is not"
tags: [feature-spec, platform, migration]
---

# Legacy DMS CSV import

## Summary

OWNER/ADMIN tenants can use **Settings → Data import** to upload legacy DMS CSV exports for **customers**, **vehicles**, **supplier price lists**, and **labor operations (Arbeitswerte)**, map columns, run a synchronous **dry-run**, review per-row actions, and **apply** results idempotently. External IDs from the source system are stored in `external_id_mappings` for reconciliation.

## incadea replacement strategy

[ADR-0031: incadea Migration and Hard Cutover to ACP](../../01-ADR/2026-10-19-incadea-migration-hard-cutover.md) records the accepted replacement strategy: 1–2 rehearsals, a hard cutover at a month/VAT-period boundary, and no parallel run. The wizard described below is the existing import foundation; it does not yet implement the complete migration scope.

Migration uses only canonical CSV v1 plus a manifest ([AUT-621](https://linear.app/auto-core-platform/issue/AUT-621)); the read-only extractor stays in a separate private repository. No proprietary source definitions or excerpts belong in ACP. Each source company maps to one legal entity and a distinct `incadea:<source company>` namespace for `ExternalIdMapping`.

Historical documents require separate read-only `LegacyDocument` tables and write-once evidence retention; they are excluded from ACP invoices, numbering and accounting exports under unchanged ADR-0023. The source export remains the archive of record. The staging-row purge described below must not delete retained document evidence. Open receivables remain accounting-owned and display-only in ACP.

The [canonical migration CSV 1.1 specification and manifest schema](migration-csv-format.md) extends the [preserved 1.0 contract](migration-csv-format-v1.0.md) (AUT-621) with complete vehicle (AUT-647), tyre (AUT-648), open-order (AUT-649) and history/open-item (AUT-650) dictionaries; validator, fixtures and preset implementation belong to [AUT-645](https://linear.app/auto-core-platform/issue/AUT-645). [AUT-634](https://linear.app/auto-core-platform/issue/AUT-634) owns the [cutover runbook](../../05-Runbooks/dealer-cutover.md), including the real-data DPA gate, archive evidence, GDPR filtering, per-entity RKSV readiness and business sign-offs.

The operational steps for any old system are in the [dealer cutover runbook](../../05-Runbooks/dealer-cutover.md).

## Settings UI

The shipped five-step wizard is available to users who can manage team settings:

1. Choose the entity and source system.
2. Upload a CSV and review the detected headers and preview rows.
3. Map CSV columns to import fields, or load and save a mapping profile for the entity and source system.
4. Run a dry-run, then filter and review the resulting rows by action or errors. Files above the synchronous threshold (10 MiB for all types; for `PART_SITE_HISTORY` and `PART_SITE_MONTHLY_QUANTITY` also 20,000 rows) are stored in object storage and validated in the background; the wizard shows batch progress and an ETA while the job status is `APPLYING`.
5. Apply the dry-run after reviewing the result. Large jobs apply in batches with the same progress UI; workers can resume after interruption without duplicating rows already committed (`external_id_mappings` / row freshness guards).

The wizard can download entity templates and error-row CSVs. Marketing-consent columns are ignored by the import engine and reported as warnings.

**German export files (AUT-3481).** The wizard templates (customer, vehicle, price list, labor operation, supplier, part, stock limits per site, part history (dates and months), tyre set, legacy open items) have German headers and example rows; delete or overwrite them before importing. The old English headers are still mapped. Readers (`import-german-values.ts`) accept the program code or the German word:

- Part amounts: `12,50`, `1.234,56`, at most 2 decimals. A value like `1.200` is read by the column or file format, or the user is asked (AUT-3475); it is never read as thousands on its own.
- Units: `Stk`, `Liter`, `Meter`, `kg`, `Satz`; a stored `Stk` counts as `pcs` and is not rewritten on re-import. Countries (customer, supplier): `Österreich`, `Deutschland`, `Schweiz` and other European names.
- Legacy open items (AUT-2967): amounts `1.234,56`, `1234,56` or `1234.56` (`1.234` is rejected), days `TT.MM.JJJJ`, types Rechnung, Gutschrift, Zahlung, Rückzahlung, Mahngebühr, hold ja/nein (blank = no), instalments optional. See [open items](migration-csv-history.md#open-items-implementation-aut-630).
- Supplier brands: `VW, Audi` (a JSON array is still read).
- Tyre sets: season, rim type and status as German words; days as `TT.MM.JJJJ`; tread depth and DOT per wheel in the columns `tread_depth_fl…rr` and `dot_code_fl…rr`, as an alternative to `positions_json` (not both).

**Customer phone numbers (AUT-4905).** `phone` is the preferred number; `phone_mobile`, `phone_home`, `phone_work` and `phone_other` each add one number with its kind. One function (`planImportedPhones` in `customer-import.phones.ts`) decides for create, update, dry run and preview:

- Numbers are compared by their digits (+43 equals 0). A known number never gets a second entry; only its kind is written. An unknown number in `phone` replaces the preferred one, a known one swaps places with it.
- A customer without a number gets the first filled column as preferred number. Numbers missing in the file are not removed.
- At five numbers the stored ones stay and each further column gets the row warning `IMPORT_CUSTOMER_PHONES_FULL`. This includes `phone` when its new number would push out a preferred number that a kind column of the same row names.
- `fill_empty_only` keeps a stored preferred number and a stored kind, and adds numbers only to a customer without further ones.
- Undo restores the whole list. A job applied before AUT-4905 stored only `phone`: undo then makes that number the preferred one and keeps the other numbers of today.

### Dry-run mapping lookups

Vehicle party and vehicle due date imports load external ID mappings for the current planning slice. They trim and deduplicate IDs per entity type and query up to 1,000 keys at a time within the tenant and import source. Vehicle party imports also look up mappings by stored party ID for vehicles in the slice so an owner mapped under another external ID cannot be adopted again. This applies to synchronous dry runs and background replanning and preserves row results and order.

File-proportional matching for the remaining imports requires indexed keys that preserve the existing normalization. Supplier EAN has no index and matching trims stored values. Customer email and name keys, labor codes, supplier SKUs and vendor article numbers also use normalized values. Vehicle plate matching needs a verified backfill for legacy rows before it can rely on the indexed `plate_normalized` column.

### Import sources (AUT-809)

Each tenant configures a list of **import sources** (normalized lower-case slug keys with display labels) in Settings → Data import. One source can be marked as the default. The wizard source step shows a select of the tenant's configured sources instead of a free-text field. This prevents re-import typos from creating duplicate `ExternalIdMapping` rows.

- **API endpoints:** `GET/POST/PATCH/DELETE /imports/sources` (tenant admin only).
- **Validation:** `POST /imports` and `POST /imports/mapping-profiles` reject unknown source keys with `IMPORT_UNKNOWN_SOURCE` (400). The silent fallback to `'legacy'` has been removed.
- **Migration:** A data migration creates one import source per distinct `source_system` already used in `import_jobs`, `external_id_mappings`, and `import_mapping_profiles` for each tenant. Keys are kept byte-identical (no renaming) and are never truncated — the column is unbounded, so historical names longer than 64 characters migrate unchanged.
- **Key format:** Lower-case alphanumeric, hyphens, and underscores only; max 64 characters per segment; must not start or end with a hyphen. Canonical migration keys keep their manifest form `source_name:source_company_code` (one colon, each segment max 64 characters), so the seeded preset, the manifest validator, and the tenant source share one namespace.
- **Default:** At most one source per tenant can be the default; default changes are serialized per tenant and a partial unique index enforces it.

### History and resume

The tab has two views: **Import** (the wizard) and **History** (`Verlauf`). History lists this tenant's jobs from `GET /imports` (newest first, paged) with a status badge, the localized entity-type label, source, totals, the resolved user, and the date — never raw enum values. It is gated to tenant admins like the endpoint. Opening a row sets `?job=<id>` and returns to the wizard, which rehydrates the saved mapping, options, file fingerprint, and vendor from `GET /imports/:id` before picking the step from the job status with the same mapping as the live background sync (`syncBackgroundJobProgress`): `DRY_RUN_DONE` → dry-run report, `APPLYING` (dry-run phase) / `CANCELLED` → read-only dry-run report, `APPLYING` (apply phase) / `APPLIED` / `FAILED` → result. Because the mapping, options, and fingerprint are restored, a resumed `DRY_RUN_DONE` job is not treated as stale and can be applied without re-uploading the file. A background `APPLYING` dry run keeps polling; a `FAILED` job shows the localized AUT-816 reason and can be re-applied under the existing apply rules (the backend re-checks that the upload and rows are still retained and rejects an ineligible job). Row context actions (open/resume, cancel, download errors, undo) are registry entity actions (`importJob.*`) with the same admin gating; Cancel is offered only while a background dry run is still cancellable, never during the apply phase. Undo is supported for completed and partially applied jobs (see below); deleting jobs is out of scope; retention is unchanged.

### Import undo (AUT-813)

Tenant admins (`OWNER`/`ADMIN`) can undo a completed or failed import job with applied rows:

- **Preview (`POST /imports/:id/undo/preview`):** Evaluates all applied rows in the job and returns counts and itemized lists of records to delete, records to restore, conflicts, and blocked records.
- **Undo execution (`POST /imports/:id/undo`):**
  - **Created records:** Records created by the import are permanently deleted (or deactivated where the domain only soft-deletes) along with their `external_id_mappings` entries (`first_seen_import_job_id = job.id`).
  - **Updated records:** Restored to their pre-import state using the per-row `before_snapshot_json` captured during the apply run. Supplier price lists revert via `CatalogPriceHistory`.
  - **Downstream reference guard:** Records that have since been referenced by downstream operational models (work orders, estimates, invoices, credit notes, stock movements, purchase orders) are strictly **blocked** and never deleted or modified. Finalized invoices, credit notes, and booked financial/accounting data are completely immutable.
  - **Conflict guard:** Records modified by users after the import (`updated_at > applied_at` or subsequent audit entries) are flagged as conflicts and skipped unless explicitly provided in `confirmedEntityIds`.
  - **Stock limits (AUT-4903):** a later change of only minimum stock and refill quantity does not make a price list undo a conflict for parts the import did not create; limits do not touch prices. Parts the import created stay a conflict, because undo deletes them with their limits.
  - **Idempotency & resilience:** Batch execution runs transactionally with the lease/worker pattern; jobs survive interrupted workers and resume without duplicate work. Calling undo on an already undone job is a safe no-op.
  - **Terminal statuses:** The job transitions to `UNDONE` when all eligible records are reverted, or `PARTIALLY_UNDONE` when blocked or unconfirmed conflict records remain.
  - **Audit trail:** Records a job-level `UNDO` audit entry plus per-entity audit entries for each reverted record.
  - **Re-import:** Because mappings for created records are removed, re-importing the file creates fresh records cleanly without duplicates.

### Canonical migration CSV v1 preset and manifest validator

[AUT-645](https://linear.app/auto-core-platform/issue/AUT-645) adds a **Canonical migration CSV v1** mapping preset (English `snake_case` headers mapped 1:1) for **customers**, **vehicles**, and **labor operations**, seeded for the default tenant under source system `synthetic_dms:synth_fixture` together with synthetic fixtures in `apps/core-api/test/fixtures/migration-csv-v1/`. Select the preset in step 3 of the wizard after choosing the manifest `source_system`.

Before a dry-run, optional `options.migration_manifest` validates the uploaded CSV file against the declared `manifest.json` entry (hash, row count, headers, enums, and control totals for the staged file). Full bundle validation is available at `POST /imports/canonical-migration/validate` (multipart: `manifest` + `files`). Format versions **1.0** and **1.1** are supported; 1.0 rejects reserved outline filenames explicitly. Nonempty files without an installed import handler are rejected with a blocking capability error.

### Labor operations (`LABOR_OPERATION`)

- Template columns (German headers): Arbeitswert-Nr, AW-Code, Beschreibung, Vorgabezeit (Std.), Stundensatz, optional internal cost, category name, and optional vehicle fitment (make, model, year from/to, engine code).
- "Vorgabezeit (Std.)" holds decimal hours; the import converts them to AW with the minutes per AW of the make (`make`, else the existing operation, else the fitment make "Marke"), else the tenant value (AUT-4338).
- Unknown category names import with `category_id = null` and a dry-run warning.
- Duplicate **code** within the file is an error; duplicate **code** in the tenant follows `update_existing` (update vs skip) like other entity types.
- Apply writes `LaborOperation` rows and optional `LaborFitment` rows; external IDs map through `external_id_mappings`.

### Vendors (`VENDOR`)

- Canonical `vendors.csv` columns (`external_id`, `name`, `account_number`, `email`, address fields, `supported_brands`).
- Missing `email` generates the deterministic placeholder `migration-<sha256(source_system + LF + external_id)>@example.invalid` with a warning; unknown brands in `supported_brands` fail row validation. A filled address is kept on the import row and warned, because `Vendor` has no address columns.
- Apply writes `Vendor` rows with `supportedBrands` and `external_id_mappings` (`VENDOR`); vendors are offered before parts in the wizard.

### Parts (`PART`)

- Canonical `parts.csv` columns (`external_id`, `sku`, `name`, `unit`, `cost_price`, `retail_price`, `ean`, `make`, `revenue_group_code`, `vendor_external_id`, `vendor_part_no`, `superseded_by_external_id`, `core_charge_net`, `is_core_part`).
- Matches by `external_id` -> `sku` -> `ean`; duplicate `sku` in the file errors. Unknown `vendor_external_id` raises a warning and still creates the `CatalogItem` without a `VendorArticle`.
- A unit outside `pcs`, `l`, `m`, `kg`, `set` (after the German aliases) raises a warning. An update that would change the unit of a part with stock, movements, orders or reservations errors in the dry run, like on apply.
- Supersession (`superseded_by_external_id`) is validated for cycles in dry-run and linked in a second pass after apply. Core/deposit parts (`is_core_part`, `core_charge_net`) are stored on `CatalogItem.specs` with a dry-run warning (no tax/invoice behavior).

### Stock limits per site (`PART_SITE_SETTING`, AUT-4903)

- One row per part and site. Template columns: `Artikelnummer`, `Standort-Code` (both required), `Mindestbestand`, `Auffüllen auf`.
- The part is found by part number, the active site by its exact code. An unknown part, an unknown or inactive site, or a second row for the same part and site is a row error; the other rows are imported.
- An empty cell keeps the stored value. `löschen` or `delete` (any case) removes it; removing the minimum also removes the refill quantity. `-` cannot be the mark, because the CSV reader escapes cells that start with it.
- Values follow the rules of the part page ([inventory spec](../Inventory/inventory-and-catalog.md#stock-limits-per-site-aut-3142-aut-4903)): 0 to 1,000,000 with at most 3 decimals.
- `update_existing` and `fill_empty_only` have no effect and are not offered in the wizard. Equal values are skipped, so a repeated file writes only differences.
- Apply locks the part, checks the values again and refuses a row whose stored values changed since the dry run (`IMPORT_ROW_STALE`). It writes no `external_id_mappings`, so a level that was removed by hand can be imported again. Each change is in the audit log of the part, with the site.
- Undo is not supported for this type.

### Part history before ACP (AUT-4904)

Types `PART_SITE_HISTORY` (dates) and `PART_SITE_MONTHLY_QUANTITY` (months). Two optional files take over when a part was last sold and how much per month; each works without the other. They write only `catalog_item_site_history` and `catalog_item_monthly_history`: no stock movement, so stock, cost, ledger and exports stay as they are. Use of the values: [inventory spec](../Inventory/inventory-and-catalog.md).

- **Dates file**, one row per part and site: `Artikelnummer`, `Standort-Code` (both required), `Letzter Abgang`, `Letzter Zugang`, `Erster Zugang`. Days as `TT.MM.JJJJ` or `JJJJ-MM-TT`, from 1900 on (a placeholder like `01.01.0000` is a row error). An empty cell clears the stored date; a column that is missing or not mapped keeps it. At least one date column is needed. A row without any date afterwards is removed. The first receipt must not be after the last one.
- **Months file**, one row per part, site and month: `Artikelnummer`, `Standort-Code`, `Monat`, `Abgang` (all required). Month as `11/2026`, `11.2026`, `2026-11` or a full day. Quantity from -1,000,000 to 1,000,000 with at most 3 decimals. The person who prepares the file deducts returns, so a month below zero is allowed. `löschen` or `delete` removes a stored month. Months that are not in the file stay.
- **Cutover day of a site** (`site-cutover-day.ts`): the latest opening stock date of the site, or the day of its first booking without an opening stock. It is never later than the first issue in ACP, so a forgotten shelf opened later does not move it, and never later than today. A site without any booking has none: its rows are refused with `IMPORT_PART_HISTORY_NO_CUTOVER`, so the opening stock comes first.
- **Allowed values.** Days up to and including the cutover day. Months up to the month of the day before the cutover, and at most 36 months: with cutover 1 November 2026 the last month is 10/2026, with 15 November it is 11/2026. Later values are refused with `IMPORT_PART_HISTORY_AFTER_CUTOVER`, older months with `IMPORT_PART_MONTH_TOO_OLD`. A row that only removes values is not checked against these limits. Only the dry run checks them, not apply.
- A second row for the same part and site, or for the same part, site and month, is a row error. Equal values are skipped, other values replace the stored ones. `update_existing` and `fill_empty_only` have no effect.
- Apply takes no lock on the part, so sales go on. It refuses a row whose stored values changed since the dry run, or whose part or site is gone (`IMPORT_ROW_STALE`). It writes no `external_id_mappings`, so a removed value can be imported again.
- The audit log has the import job (created, applied) but no entry per row. Undo is not supported; a wrong value is replaced or removed with another file.
- 100,000 months are only about 3 MB, so these two types also have a row limit for the check inside the upload request. Apply writes one row per transaction like the other types.

### Legacy service order and invoice history (`LEGACY_INVOICE`, `LEGACY_SERVICE_ORDER`)

[AUT-629](https://linear.app/auto-core-platform/issue/AUT-629) imports canonical `legacy_documents.csv` and `legacy_document_lines.csv` (see [CSV 1.1 history](migration-csv-history.md)) as read-only `LegacyDocument` / `LegacyDocumentLine` rows. They are never ACP invoices ([ADR-0023](../../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md)): no invoice list, numbering, accounting export, export readiness or KPI revenue code reads them (guarded by `legacy-document-isolation.spec.ts`).

- **Two jobs per history set.** Import customers and vehicles first, because the write-once trigger freezes the customer and vehicle links of a document and an unchanged re-run skips it. Then run the documents file, then the lines file, both with the same entity type and source system. A file with a `document_external_id` mapping is read as lines; otherwise as headers. `LEGACY_INVOICE` takes `INVOICE` and `CREDIT_MEMO`; `LEGACY_SERVICE_ORDER` takes `SERVICE_ORDER`, `QUOTE`, `WARRANTY_CLAIM`, `SERVICE_CONTRACT`, `TYRE_ORDER` and `VEHICLE_HISTORY_SUMMARY`. A row of the other group is an error.
- **Links.** Customer, bill-to and vehicle resolve through `external_id_mappings`; the site resolves by site code, the legal entity through the site or the tenant's only legal entity. An unknown reference is stored unlinked with a warning (`IMPORT_UNKNOWN_CUSTOMER`, `IMPORT_UNKNOWN_VEHICLE`, `IMPORT_UNKNOWN_SITE`, `IMPORT_UNKNOWN_LEGAL_ENTITY`).
- **Credit memo links (AUT-4371).** `corrected_doc_no` (optional column) is stored as text. The detail read resolves `corrected_document` and `credited_by` within tenant, source system and company, only when exactly one invoice has the number; see [CSV 1.1 history](migration-csv-history.md).
- **Evidence.** `payload_json` keeps the source row cells unchanged next to the normalized projection; `payload_sha256` is the SHA-256 (hex) of the UTF-8 JSON text of the source cells as `[column, value]` pairs sorted by column name (code-unit order), values exactly as read, not over the raw byte slice. The sort keeps the digest independent of column order and recomputable from the stored JSONB. Example: the cells `{"b":"2","a":"1"}` serialise to `[["a","1"],["b","2"]]` and hash to `5f13efef7cdd95e7a0171a4cc6ef643955a42f10ad9dd98c6b2f1f4e6903f7f5`. Document and line rows hash their own row; the line digest is kept in the line's `payload_json`. `retain_until` is 31 December of the document year plus 7; `legal_hold` comes from the file. Original number and date are kept; credit memo totals stay in the memo's own polarity.
- **Negative totals (AUT-4310).** `net_total`, `vat_total` and `gross_total` are signed for every document type except `VEHICLE_HISTORY_SUMMARY` (all zero). `net_total + vat_total = gross_total` and the VAT breakdown sums stay enforced. A negative total is imported exactly, with the dry-run warning `IMPORT_LEGACY_NEGATIVE_TOTAL`.
- **Replay.** An unchanged row is skipped. A changed source row for an existing document or line is an error `IMPORT_EVIDENCE_IMMUTABLE` and the record is not touched. A new line for a document that already has lines is also a conflict (frozen line set).
- **Cost bearer.** `cost_bearer_label` maps to `CostBearer` when it is `CUSTOMER`, `WARRANTY`, `GOODWILL` or `INTERNAL`; any other label stays in the line payload only.
- **Scope of the read API.** `OPEN_ITEM` rows (from the `LEGACY_OPEN_ITEM` import, restricted to `legacy_open_item.read`) are excluded from list, detail, PDF and legal hold. A changed `doc_type` for an existing external id is reported as `IMPORT_EVIDENCE_IMMUTABLE`, never as a second record.
- **Follow-up (AUT-1221).** One issue covering: PDF ingest with `file_sha256` and the trigger migration; list indexes for `LegacyDocument` (`vehicle_id`, `customer_id`, `bill_to_customer_id` with `doc_date DESC, id DESC`); per-site access gating of the read API; a database guard against concurrent import jobs (the frozen-line-set and `doc_type` conflicts are only checked in the dry run, so run history imports one job at a time); several cost bearers per job in the detail.
- **Runbook.** The line set of a document is frozen by its first lines run: a later line with a new `line_no` is `IMPORT_EVIDENCE_IMMUTABLE`. Import each document's lines in one job, and fix invalid lines before the first lines run, otherwise a purge is needed. `document_totals` are only computed for `LEGACY_INVOICE`; per-type counts for service orders are not reconciled by the import.
- **Open points.** The original PDF bytes (`file_ref`/`file_sha256`) are not ingested by this import; `pdf_asset_name` only raises `IMPORT_LEGACY_PDF_PENDING`. The write-once trigger freezes `file_ref`, `file_sha256`, `customer_id` and `vehicle_id` after insert, so attaching a PDF later needs a trigger migration or a purge and re-import; this is follow-up work. AC 1 (`file_sha256` and original PDF) therefore stays open in AUT-629 ; it moved to AUT-1221 (PDF ingest, `file_sha256`, trigger migration). Per-site access gating of unassigned history is also not part of this change. `legal_entity_code` is read and required but not looked up: the legal entity comes from the site or the tenant's only legal entity.

#### Control sums per year-month

A `LEGACY_INVOICE` dry-run that carries the manifest (`options.migration_manifest`) reports `totals.document_totals`: net, VAT, gross and row count per year-month and document type (`INVOICE`, `CREDIT_MEMO`), the manifest control sum for the same bucket and the signed difference. Sums and control sums may be negative. A control bucket without any file row appears with zero totals, so a missing month shows as a difference. Rows in error are not counted. The upload does not block on a difference; the report is part of the job totals returned by the import API.

#### Read API (`/api/legacy-documents`)

| Method | Path | Notes |
|--------|------|--------|
| GET | `/legacy-documents` | Cursor list; filters `vehicle_id`, `customer_id` (sell-to or bill-to); roles OWNER, ADMIN, SALES, ACCOUNTING, DEMO |
| GET | `/legacy-documents/:id` | Detail with lines grouped by job and the VAT buckets |
| GET | `/legacy-documents/:id/pdf` | Original PDF when stored, else 404 |
| PATCH | `/legacy-documents/:id/legal-hold` | OWNER/ADMIN only; the only mutable field; audited |

The vehicle and customer detail pages show a read-only **Historie (Vorsystem)** tab with the label *Altbeleg aus Vorsystem, nicht in ACP erstellt*. **Korrektur als neues ACP-Dokument** opens a new draft sales order that references the legacy number in its notes; the legacy record is not changed.

### Open workshop orders (`OPEN_WORKSHOP_ORDER`)

[AUT-631](https://linear.app/auto-core-platform/issue/AUT-631) imports canonical `open_orders.csv`, `open_order_tasks.csv` and `open_order_lines.csv` as new ACP orders with an ACP order number. Columns, codes and the differences from the CSV contract are in [open orders](migration-csv-open-orders.md#implemented-behaviour-aut-631).

1. Import customers, vehicles, labor operations and parts first, and take the opening stock.
2. Finish partly invoiced orders in the old system. They are left out and reported.
3. Run three jobs with the same source: orders, then tasks, then lines. Read the preview before each apply. The file kind is recognised by its columns (`task_external_id` = lines, `order_external_id` = tasks).
4. Check `totals.open_orders` of the lines job (`GET /imports/:id`). It lists imported orders without lines or with another net total than the order file, with the reason where the file shows it. An order without lines stays on the list until somebody adds lines or cancels it, and keeps its vehicle busy while it is open. Do not invoice them before that is explained.
5. Fix refused rows and run the same file again. One refused line holds back all lines of its order. Rows already imported are skipped. Finish all three files before the workshop starts on the orders: once work on an order has begun, its remaining rows are refused (`IMPORT_ORDER_NOT_OPEN`).
6. Give appointments a bay and a mechanic in the planner, and reserve parts that were reserved in the old system.

Good to know:

- The payer comes from `bill_to_external_id`. When it is empty, ACP takes the payer as for a new order (AUT-4623): the bill-to or leasing party of the vehicle, else the default payer of the customer. The orders preview names that payer (`IMPORT_ORDER_PAYER_INFERRED`). The lines must name the same payer as the order, so when the old system billed someone else, name them in `bill_to_external_id` before applying (the ordering customer too). After apply, change the payer on the order.
- Shop supplies are added on the invoice when they are switched on for the company. If the old order already has such a line, remove one of them, or the customer pays twice.
- There is no undo. Cancel a wrong order in ACP; to import it again, run the orders job with `open_order_reimport_cancelled`. For parts issued before the cutover that are still in the car, choose "Kommt nicht zurück" in the cancel dialog.
- A part issued before the cutover goes back to stock with "Entnahme zurücknehmen" and a bin.

The import never writes stock movements, invoices, approvals or notifications.

## API (`/api/imports`)

| Method | Path | Notes |
|--------|------|--------|
| POST | `/imports` | Multipart CSV + `mapping` + `options`; dry-run (sync for small files, background for large) |
| GET | `/imports` | Paged job list for the tenant, newest first; filters `status`, `entityType`, `source`; tenant admin only (OWNER/ADMIN, else 403). Per job: id, status, entity type, source, file name, totals, `created_by`, timestamps, and the AUT-816 `apply_failure_code` when `FAILED`. Never row data or PII. |
| POST | `/imports/:id/cancel` | Cancel a background dry-run before apply |
| GET | `/imports/:id` | Job summary |
| GET | `/imports/:id/rows` | Paged rows; filter `action`, `hasErrors` |
| GET | `/imports/:id/errors.csv` | Error rows CSV |
| POST | `/imports/:id/apply` | Applies dry-run plan |
| GET | `/imports/templates/:entityType` | German headers + field list |
| GET | `/imports/templates/:entityType/csv` | Downloadable template |
| POST | `/imports/canonical-migration/validate` | Validate manifest + CSV bundle before cutover rehearsal |
| GET | `/imports/sources` | List tenant import sources |
| POST | `/imports/sources` | Create import source |
| PATCH | `/imports/sources/:id` | Update import source label or default flag |
| DELETE | `/imports/sources/:id` | Delete import source |

## Options

A dry run refuses unknown option keys with 400 `IMPORT_UNKNOWN_OPTIONS` (AUT-4307); a new key belongs in `DRY_RUN_OPTION_KEYS`.

- `cutover_date` (`YYYY-MM-DD`): migration cutover day. A manifest date wins; a different option is rejected.
- `missing_bin_mode`, `default_location_code` (opening stock)
- `update_existing` (default `false`)
- `fill_empty_only` (default `false`)
- `allow_missing_vin` (vehicles)
- `open_order_quotes`, `open_order_quotes_from`, `open_order_reimport_cancelled`, `open_order_tax_codes` (open workshop orders)
- `invalid_vat_as_error` (customers)
- Supplier price list options (`vendor_id`, price-jump acceptance) apply only to `SUPPLIER_PRICE_LIST`.

## Retention

Applied import jobs keep their header row and `external_id_mappings` for reconciliation. Row payloads (`import_job_rows`, including normalized CSV fields) are purged on a daily schedule when `status` is `APPLIED` and `appliedAt` is strictly older than **180 days** (`IMPORT_JOB_RETENTION_DAYS`). Dry-run, in-progress, failed, and cancelled jobs are never purged (no finish timestamp without a schema change). Job totals on `import_jobs` are not changed.

## Release notes

Expand-only migration adds `import_jobs`, `import_job_rows`, and `external_id_mappings`, and extends `ImportEntityType` with `LABOR_OPERATION`. No changes to `customers` / `vehicles` columns beyond mapping usage.
