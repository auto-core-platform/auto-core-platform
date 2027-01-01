---
title: "RZL Accounting Export (ACP-RZL-AT-EUR-1)"
date: "2026-12-26"
module: "Finance"
status: draft
status-note: "official Euro-Version layout (AUT-2906), profile disabled, no test import by an accountant yet"
linear-issue: "https://linear.app/auto-core-platform/issue/AUT-350"
linear-hardening: "https://linear.app/auto-core-platform/issue/AUT-521"
linear-project: "https://linear.app/auto-core-platform/project/legal-invoicing-and-accounting-export-e2ee5c7e7695"
tags: [feature-spec, finance, accounting, export, austria]
---

# RZL Accounting Export (ACP-RZL-AT-EUR-1)

## Summary

AT legal entities export a closed period of STANDARD-VAT invoices and credit notes as an RZL FIBU import CSV. The file is built only from the frozen accounting allocation of each committed line, never from live revenue groups. This spec covers AUT-350 steps 2 to 5: pinned specification, serializer, per-entity profile configuration with a settings UI, and a release gate that keeps the profile disabled.

It depends on [[datev-accounting-export]] (run, replay and authorization model), [[legal-invoicing-and-credit-notes]], and [[2026-09-20-legal-invoicing-and-accounting-export|ADR-0023]]. It follows ADR-0023's rule that a supported PDF does not imply a supported accounting export.

**Status: official layout, not yet imported; profile disabled.** Since AUT-2906 the file is RZL's published Euro-Version booking import (identifier `RZL-FIBU-IMPORT-EURO-1`). No tax adviser has imported a file yet (see "Open items"). Until one has, the platform flag stays off and no production tenant enables the profile.

## Scope

Must-have: serializer registered in the existing export serializer registry; profile fields for firm number and Steuercodes per legal entity; export-only readiness gaps; settings UI; generation blocked unless the release flag is on; committed sample export with golden tests.

Out of scope: real RZL import validation (AUT-368); enabling the profile for any tenant; margin-scheme postings; exempt, reverse-charge and intra-community treatments; BMD (AUT-351); the margin snapshot work (AUT-349); the lift of the export block (AUT-369); purchases, payments and general-ledger balancing.

## Official format description

RZL Software GmbH, *Handbuch Datenimport*, August 2026, chapter 2 "Datenimport Buchungen (Euro-Version)":
<https://rzlsoftware.at/fileadmin/user_upload/PDF_Schnittstelle/RZL_FIBU_Import_Schnittstelle.pdf> (read 2026-12-26).

The handbook's own example bookings are committed in `fixtures/rzl-fibu-handbook-examples.reference.txt`, and `rzl-fibu-import.golden.spec.ts` reproduces them field by field.

## File rules

| Item | Value |
|---|---|
| Encoding | Windows-1252, no BOM. Other characters block the run. |
| Rows | 41 fields separated by `;`, each row closed by CRLF, no header row, no quoting |
| Text | `;`, `"`, CR, LF and a leading `=`, `+`, `-`, `@` are rejected, not escaped |
| Amounts | decimal comma, two places, no thousands separator |
| Dates | `TTMMJJJJ` |
| Limits | as DATEV: 10,000 documents and 20 MiB per run |

## Booking lines

A booking with one row is written as two lines with `Buchungsart` 1: the debtor or creditor line (gross, no tax amount) and the counter line (net and `Steuerbetrag`). A document with several rows on one account is a split booking: one total line (`Buchungsart` 4, `Gegenkonto` 0) and one line per row (`Buchungsart` 3). `USt-Schlüssel` and `USt-Code` of the total line are 0 when the rows differ.

`Steuerbetrag` is negative when the booking takes a sale or purchase back (credit note, supplier credit, negative line).

| Field | Rule |
|---|---|
| Kontonummer, Gegenkonto | 1 to 9 digits |
| OP-Nummer | Digits of the invoice or bill number without leading zeros (last 16); a credit and a reversal use the original's. Empty for stock and vehicle bookings. |
| Beleg-Datum, Waehrung | frozen document date, `EUR` |
| Sollbetrag, Habenbetrag | one holds the amount, the other `0,00` |
| Belegkreis | `AR` sales, `ER` purchases, `BA` customer money, `BV` stock and vehicle bookings |
| Belegnummer | document number, last 15 characters |
| USt-Land | `1` (Austria) |
| USt-Schluessel | the configured Steuercode (at most 2 digits); empty for plain bookings and money paid for customers |
| USt-Code | `2` sales, `1` purchases; empty without a Schluessel |
| UID-Nummer | buyer's VAT ID on tax-case sales; empty when it is not 4 to 14 letters and digits |
| USt-Sondercode | `99` customer payment, refund and offset; `14` reverse-charge sale with Schluessel `1` |
| Buchungstext, 2. Zeile | booking text, 40 characters each |

All other fields stay empty. Zero-gross lines are not written. Rows keep the candidate order.

The firm number, chart and account length stay profile settings; the Euro-Version file does not carry them.

## Steuercodes

| Code | Meaning in this profile |
|---|---|
| `20`, `13`, `10` | Configured per legal entity for 20%, 13% and 10% STANDARD VAT (`serializerParams.rzl.steuercodes.vat20/vat13/vat10`). Digits only. The profile accepts 1 to 4 characters, but the file takes at most 2, so a longer code blocks the affected documents. No value is stored by default. The UI offers "Use suggested codes 20 / 13 / 10", which only fills the form until the admin saves. |
| `icSupply`, `reverseCharge`, `export`, `thirdCountryService` | Configured per legal entity for invoices with a confirmed tax case (see "Zero-rate (0%) decision"). No value is stored by default. |
| Any other rate | Blocked with `UNSUPPORTED_EXPORT_TAX_MODE`. |

The export reads Steuercodes only from the run's frozen profile snapshot (`profile_snapshot`), so a later settings change never rewrites an existing run.

## Documents RZL cannot take

In addition to the cases under "Documents left out of the file":

| Case | Outcome |
|---|---|
| Account missing or not numeric, or Steuercode longer than 2 digits | blocks (`ACCOUNTING_MAPPING_INCOMPLETE`) |
| IG supply or reverse-charge sale without the buyer's VAT ID (the handbook requires it) | left out (`UNSUPPORTED_EXPORT_TAX_MODE`) |
| Bill with tax and an IG, reverse-charge or third-country code | left out (`PURCHASE_RATED_LINE_NOT_EXPORTABLE`) |

## Zero-rate (0%) decision

**Decision (best-effort, recorded as AUT-350 requires; no accountant wait):** a line with VAT rate 0.00 and a non-zero gross is **left out of the file** (code `UNSUPPORTED_EXPORT_TAX_MODE`, AUT-2876) instead of blocking the run. A zero-gross zero-rate line is ignored and does not block.

Reasons: ADR-0023 forbids inferring an exempt, reverse-charge or intra-community treatment from a zero tax amount or from the country. Mapping 0% to a Steuercode needs an approved treatment decision for the specific case. Until one exists, ACP does not guess a code: the document is left out and reported, never posted wrongly. It is not dropped silently (see "Documents left out of the file"). AUT-368 confirms or changes this decision.

**Confirmed tax case (AUT-3330):** a 0 % line of an invoice with a Steuerfall (`IC_SUPPLY`, `REVERSE_CHARGE`, `EXPORT`, `THIRD_COUNTRY_SERVICE`) is booked, not left out. It uses the revenue account mapped for `tax_case:<CASE>` and the Steuercode configured for that case (`serializerParams.rzl.steuercodes.icSupply/reverseCharge/export/thirdCountryService`, BMD likewise). No value is stored by default; without it the document is blocked with `ACCOUNTING_MAPPING_INCOMPLETE`. Which codes to use is the accountant's decision.

## Documents left out of the file (AUT-2876)

Documents the profile cannot book however it is configured do not block the run. They are left out of the file and reported with the run:

- `UNSUPPORTED_EXPORT_TAX_MODE` (margin scheme without an enabled margin profile, 0 % lines),
- `CANCELLED_DOCUMENT` (a cancelled invoice has no posting; it is not exported, with or without a credit note),
- `PURCHASE_PROFILE_UNSUPPORTED` and `PURCHASE_TAX_RATE_UNSUPPORTED` (AUT-2430).

A document that also has a fixable blocker (for example `ACCOUNTING_MAPPING_INCOMPLETE`) stays blocked, so the fix is not hidden. Fixable blockers (missing account, ownership evidence, creditor account) still block.

The preview returns `leftOut` (count, signed gross sum, documents with number, date, amount and reason); the left-out ids are part of the preview hash. The run stores the same in `accounting_exports.left_out`; history and detail show count, amount and numbers, and the UI offers the list as a CSV for manual booking.

## Other profile rules

- **Country:** only AT allocations. A DE allocation on the RZL profile blocks with `UNSUPPORTED_EXPORT_COUNTRY`. The RZL profile can be enabled only for AT legal entities.
- **Tax treatment:** DATEV BU keys (`manual_bu`) are not used by RZL and block with `ACCOUNTING_MAPPING_INCOMPLETE`. RZL rows use Steuercodes only, so a row can never carry both mechanisms.
- **Supplier numbers:** characters the file cannot carry are rewritten by the same rule as for DATEV and named in the preview (AUT-4884, see `datev-accounting-export.md`).
- **Margin scheme:** blocked as before (`UNSUPPORTED_EXPORT_TAX_MODE`).
- **Debtor convention:** one collective debtor account per legal entity (`default_debtor_account`). Per-customer debtor accounts are not emitted, as in ADR-0023.
- **Revenue accounts:** from each frozen allocation, set by the mapping rules. No live revenue-group lookup happens at export time.
- **Global export blockers** (`ACCOUNTING_MAPPING_INCOMPLETE`, no document attached) appear in preview and block generation while any of these is missing: firm number, a Steuercode for 20%, 13% or 10% VAT, the pinned format identifier `RZL-FIBU-IMPORT-EURO-1`, chart, account length or default debtor account. The UI pins the format identifier when the profile code is RZL.
- **Issuance is unaffected.** RZL export settings are not part of `mapping_readiness`, which gates issuance. AT entities already default to the RZL profile code, so putting these fields there would have blocked invoicing.

## Date of supply (AUT-4535)

ACP writes **no date of supply and no tax period** into the RZL file. Finding of 2026-12-25:

- The official Euro-Version field list (`RZL_FIBU_EURO_PUBLIC_FIELD_NAMES`) has `Beleg-Datum` and `Valuta-Datum`, and no field named for the date of supply or the UVA period.
- What `Valuta-Datum` does for the UVA is not evidenced. It must not be used as a date of supply on a guess.
- The handbook (read 2026-12-26) describes `Valuta-Datum` only for dunning, payment and interest; it names no field for the UVA period.

Before RZL gets this function, a person checks the current RZL import handbook or asks RZL which field, if any, moves a booking into another UVA period.

**Posting date of incoming documents (AUT-4613).** The posting date selects the export run. The file has no booking-date column: `Beleg-Datum` stays the bill or credit date, and RZL takes the period from it. A bill posted in a later month than its date therefore needs a check by the tax adviser before the import (AUT-4493).

## Release gate

- Environment variable `ACCOUNTING_EXPORT_RZL_SERIALIZER_ENABLED`, default **off** (listed in `.env.example` and the env schema).
- Flag off: the profile cannot be enabled (400); preview reports `canGenerate = false`; generation returns 422 `EXPORT_PROFILE_DISABLED`; the serializer itself refuses to run. A flag switched off after a preview still fails closed.
- Flag on: the profile may be enabled for an AT entity once its export configuration is complete. `is_enabled` stays false by default.
- Production must keep the flag off until AUT-368 passes.

## Authorization, replay and storage

Unchanged from [[datev-accounting-export]]: OWNER/ADMIN with an active membership at every contributing site; closed periods only; one legal entity per run; immutable run with exact bytes, SHA-256 and frozen profile; repeat downloads return the same bytes. The filename is `RZL_<legal-entity-id>_<from>_<to>_<run-id>.csv`.

## Database impact

Firm number and Steuercodes are stored in the existing `serializer_params` JSON column, which already carries `rzl.firmNumber` and `rzl.costCenterLength`. AUT-2876 adds one nullable `accounting_exports.left_out` JSONB column (expand-only). New blockers reuse existing codes. The OpenAPI contract gains `serializer_released`, `export_missing_fields` and `serializer_params.rzl.steuercodes`.

## Open items: RZL import validation (human)

A tax adviser imports a sample file (`fixtures/rzl-sample-export.csv` or a run from a test system) into a non-production RZL client, first with "Probelauf", and confirms:

1. Totals per USt-Schlüssel match the frozen facts.
2. The `USt-Schlüssel` per rate and tax case, and the Sondercodes `14` and `99`.
3. OP numbers made of the document number's digits clear correctly. Two invoice series that differ only in letters would share a number.
4. The Belegkreis labels `AR`, `ER`, `BA`, `BV`.
5. Whether due dates or payment terms are needed, and how 0 % without a tax case is coded.

Cost centres and cost objects ([ADR-0052](../../01-ADR/2026-12-21-controlling-dimensions.md) §4) stay empty; the columns now exist.

## Valued Stock Corrections (Bestandsveränderung, AUT-1049)

- **Candidate selection**: Valued `ADJUSTMENT` transactions (`cost_basis != null`) in the legal entity and period (`createdAt`; period and Belegdatum are Europe/Vienna calendar days, AUT-2895). Unvalued adjustments are omitted.
- **Delivered once** (AUT-4672): as in [[datev-accounting-export]], “Delivered once and taken back”. The counter booking of a cancelled invoice is written like a credit note.
- **Amount & polarity**: Signed extended Wert (`quantity × cost_basis`) rounded to 2 decimals, Soll for a plus and Haben for a minus on the stock account, Belegkreis `BV`, no OP number.
- **Tax & account mapping**: no USt-Schlüssel. Both stock accounts (`stockAdjustmentStockAccount`, `stockAdjustmentAccount`) are required; without them the booking blocks.

## References

- [[datev-accounting-export]], [[legal-invoicing-and-credit-notes]], [[2026-09-20-legal-invoicing-and-accounting-export|ADR-0023]].
- Source: `apps/core-api/src/finance/accounting-export/rzl-fibu-import.serializer.ts`, `rzl-format.constants.ts`, `accounting-export-allocation-rules.ts`, `accounting-export-candidates.ts`; `apps/core-api/src/finance/accounting-profile/accounting-profile-export-readiness.ts`, `accounting-profile.serializer-params.ts`, `rzl-fibu-import.checks.ts`.
- Tests: `rzl-fibu-import.checks.spec.ts`, `rzl-fibu-import.golden.spec.ts`, `rzl-fibu-import.serializer.spec.ts`, `rzl-sample-export.spec.ts`, `accounting-export-candidates.rzl.spec.ts`, `accounting-export-allocation-rules.spec.ts`, `accounting-profile-export-readiness.spec.ts`.
