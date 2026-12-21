---
title: "ADR-0052: Controlling Dimensions Are Frozen Codes in the Accounting Snapshot"
date: "2026-12-21"
status: accepted
deciders: "Product Owner, Engineering Team; accountant review required for export fixtures"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - finance
  - accounting-export
  - controlling
  - legal-entity
---

# ADR-0052: Controlling Dimensions Are Frozen Codes in the Accounting Snapshot

## Status

**Accepted** — 2026-12-21 (Product Owner, Dejan Dosenovic). Acceptance covers the design, not activation: each legal entity stays `DISABLED` until its accountant questions are answered and a test import has succeeded (see Activation gate).

Builds on [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md) (frozen accounting allocation, export reads only frozen facts), [ADR-0022](2026-08-31-site-operational-scope.md) (site and legal entity scope) and [ADR-0051](2026-12-14-invoice-series-per-legal-entity.md) (finance settings per legal entity). It supersedes nothing. No schema or runtime change ships with this record.

## Context

Dealer groups book revenue by cost center (Kostenstelle, KSt) and cost object (Kostenträger, KTr). ACP does not model either today:

| Current implementation | Consequence |
|---|---|
| Every export serializer writes the cost-center columns empty: DATEV `KOST1`/`KOST2`, BMD `Kostenstelle`, RZL draft `KOSTENSTELLE`. BMD and the RZL draft have no cost-object column. The BMD and RZL feature specs say "Cost centers are not modeled". | The accountant re-keys cost centers by hand after every import. |
| `serializer_params.rzl.costCenterLength` (1–16) is stored and validated but not emitted. | A length rule exists without data. |
| Each invoice line freezes `accounting_allocation` in snapshot v2 (`revenueAccount`, `debtorAccount`, `taxMode`, `taxRate`, `countryIso`, …) and mirrors it into `InvoiceItem.accounting_snapshot`. Credit notes copy the original line's allocation. | This is the existing frozen-facts carrier. A new axis belongs there. |
| `Invoice.cost_bearer` (`CUSTOMER`, `WARRANTY`, `GOODWILL`, `INTERNAL`) exists since AUT-640, one invoice per cost bearer and payer. | The cost-object signal already exists per document, but only while the tenant-wide `FinanceSettings.split_invoicing_enabled` (default off) is on. With it off, one invoice per order carries `CUSTOMER` even for warranty work. `INTERNAL` lines never get an invoice. |
| `InvoiceItem.revenue_group_id` and `Invoice.site_id` / `legal_entity_id` are persisted for v2 documents. | Site and revenue category are known for every line at issuance. |
| `Brand` is tenant-wide master data with `name` / `normalized_name` and an `Int` id, no accounting code. | A brand can be recorded for reporting, but no export column takes it. |

A generic dimension-set engine (dimension, value, immutable set, canonical hash) was considered. A reference to an immutable set does not protect history: renaming a value's code would still change what a later export resolves. ADR-0023 already requires that the export never resolves live master data. DACH dealer controlling also needs three concrete axes, not arbitrary N dimensions.

## Decision

**Model cost centers as slim master data per legal entity, derive cost center and cost object deterministically at issuance, and freeze the resolved codes inside each line's `accounting_allocation`. Exporters read only those frozen codes. No generic dimension-set engine.**

### 1. Master data

- `CostCenter` — `tenant_id`, **immutable** `legal_entity_id`, `code`, `name`, `is_active`, timestamps. Composite FK `(tenant_id, legal_entity_id) → LegalEntity (tenant_id, id)`; `@@unique([tenant_id, id])`, `@@unique([tenant_id, legal_entity_id, id])`, `@@unique([tenant_id, legal_entity_id, code])`. The code is stored exactly as the accounting system expects it (no padding or transformation at export).
- `Site` gains `@@unique([tenant_id, legal_entity_id, id])` (no column change; `Site.legal_entity_id` is already immutable per ADR-0022).
- `CostCenterRule` — `tenant_id`, `legal_entity_id`, `site_id`, nullable `revenue_group_id`, nullable `brand_id` (`Int`), `cost_center_id`. Composite FKs: `(tenant_id, legal_entity_id, site_id) → Site (tenant_id, legal_entity_id, id)`, `(tenant_id, legal_entity_id, cost_center_id) → CostCenter (tenant_id, legal_entity_id, id)`, `(tenant_id, revenue_group_id) → RevenueGroup`, `(tenant_id, brand_id) → Brand`. The database, not the service, guarantees that site, cost center and rule share one legal entity.
  - Check constraint `NOT (revenue_group_id IS NULL AND brand_id IS NOT NULL)`: a brand rule always names a revenue group, so the three levels in §2 are the only possible shapes and their order is unambiguous.
  - One unique index `UNIQUE NULLS NOT DISTINCT (tenant_id, site_id, revenue_group_id, brand_id)` in migration SQL (Postgres ≥ 15; the repository already uses this form).
- `LegalEntityCostObjectCode` — `tenant_id`, `legal_entity_id`, `cost_bearer` (`CostBearer`), `code`. Unique `(tenant_id, legal_entity_id, cost_bearer)`. Only the invoiced bearers `CUSTOMER`, `WARRANTY` and `GOODWILL` are allowed (check constraint `cost_bearer <> 'INTERNAL'`, `422 COST_BEARER_NOT_INVOICED` in the API): internal work gets no invoice (ADR-0023), so a code for it would never be exported. Internal costs follow in phase 2 with the stock movements (§5). Maps each allowed cost bearer to the accounting system's cost-object code. The allowed shape depends on the exporter (§4): RZL accepts numbers only (for example `100`, `200`, `300`); letter codes such as `GAR` are only possible where the target format allows them.
- `LegalEntityAccountingProfile` gains `cost_center_mode` and `cost_object_mode`, enum `DISABLED | OPTIONAL | REQUIRED`, default `DISABLED`. Existing tenants and tests see no change. A profile whose **ACP serializer** emits no cost-object column (today BMD and RZL, §4) refuses `cost_object_mode` other than `DISABLED` with `422 COST_OBJECT_NOT_SUPPORTED_BY_EXPORTER`, so nobody expects cost objects in a file that cannot carry them.
- `cost_object_mode` other than `DISABLED` requires `FinanceSettings.split_invoicing_enabled = true`, otherwise `422 COST_OBJECT_REQUIRES_SPLIT_INVOICING`; without split invoices, warranty and goodwill work would be booked on the customer cost object. The reverse is guarded too: turning `split_invoicing_enabled` off is refused with `422 SPLIT_INVOICING_REQUIRED_BY_COST_OBJECT` while **any** legal entity of the tenant has `cost_object_mode` other than `DISABLED`, because the flag is tenant-wide and the mode is per entity. The response lists those entities. Both writes take the existing finance-settings lock, so they cannot pass each other's check.
- A profile change that alters the format rules (enabling a profile, exporter switch, `datev.costCenterMaxLength`, `rzl.costCenterLength`) is refused with `422 CONTROLLING_CODES_INVALID_FOR_PROFILE` while any active cost center or cost-object code would break the new rules; the response lists the offending codes. Fix the codes first, then change the profile.

Deactivating a cost center is allowed; frozen documents keep its code. A rule that points at an inactive cost center is a readiness blocker and blocks issuance of the lines it matches (§3). Reactivating a cost center (`is_active` from `false` to `true`) runs the same format check against the enabled export profile as creating one, because profile changes only check active codes. Hard delete of a cost center that a rule references is refused; the deletion-policy entry is added with the implementation.

Administration uses the same permission as editing the legal entity's accounting profile.

### 2. Resolution at issuance

Resolution runs inside the ADR-0023 committing transaction, after the existing locks, once per line, without a query inside the line loop (load the entity's rules and codes once).

**Cost center**, most specific match wins:

1. `site_id` + `revenue_group_id` + `brand_id`
2. `site_id` + `revenue_group_id`
3. `site_id` (site default)

The rule is selected first, then its cost center is checked. If the selected rule points at an inactive cost center, resolution stops with an error; it never falls through to a less specific rule, which would silently book the line on the wrong cost center.

Inputs: the invoice's persisted `site_id`, the line's `revenue_group_id`, and the brand of the vehicle on **the line's own source document** (the workshop order or vehicle sale the line comes from), never the invoice header. On a collective invoice (ADR-0032) a fleet customer's VW and Audi orders therefore resolve their own brand per line. Lines without a vehicle (counter sales, free lines) have no brand and fall through to rule 2 or 3. The active site switcher never influences resolution (ADR-0022 §3).

With a mode of `DISABLED` nothing is resolved for that axis and the code is frozen as `null`, even when rules or codes exist.

**Cost object:** `Invoice.cost_bearer` → `LegalEntityCostObjectCode.code`. No new domain field.

**Brand:** the vehicle's brand id and name are frozen for reporting only. No export column carries the brand in this ADR.

Frozen shape, inside `accounting_allocation` (camelCase like the existing keys):

```json
"controlling": {
  "costCenterMode": "REQUIRED",
  "costCenterCode": "4100",
  "costObjectMode": "OPTIONAL",
  "costObjectCode": "200",
  "brandId": 12,
  "brandName": "Volkswagen"
}
```

The modes are frozen with the codes, so the export judges each document by the rules that applied when it was issued, not by today's profile. Lines with different controlling values get different allocations; the existing one-update-per-distinct-allocation write keeps working.

Credit notes copy the original line's allocation including `controlling` (ADR-0023 §4) and never resolve again. ACP has no free credit note without an original invoice (ADR-0023 §4 defers free-form credit lines), so there is no credit-side resolution path; when free credits arrive, their spec must define one.

### 3. Validation in the existing gates

No separate rule engine.

- **Master-data save:** a cost-center or cost-object code that violates the length or character rules of the legal entity's enabled export profile (§4) is rejected on create, on code change and on reactivation.
- **Readiness (`accounting-export-readiness.service.ts`):** with `cost_center_mode = REQUIRED`, a blocker is reported for every active site × active revenue group of the entity for which `resolve(site, revenueGroup, brand = null)` yields no active cost center. A site default covers every combination of its site; a missing pair rule alone is not a gap. Further blockers: rules pointing at inactive cost centers (in `OPTIONAL` and `REQUIRED`, including brand rules), any of `CUSTOMER`, `WARRANTY`, `GOODWILL` without a code (when `cost_object_mode = REQUIRED`; `INTERNAL` is never checked), and codes that break the format rules. These show before anyone issues a document.
- **Issuance (ADR-0023 §2):** every resolved code is checked against the format rules of the entity's **current** export profile before it is frozen, so a legally final invoice never carries a code its export cannot accept. With `REQUIRED`, a line that resolves no code blocks issuance with a reason naming the line position and the missing axis, for example *"Kostenstelle fehlt für Position 3 (Standort WIEN, Erlösgruppe Teile)"*. A resolved code that breaks the format, or a matching rule whose cost center is inactive, blocks issuance in every mode other than `DISABLED`, for example *"Kostenstelle 4100 ist inaktiv (Position 3)"*. With `OPTIONAL`, a line that no rule matches is frozen with `null` and issues.
- **Export:** a document whose frozen mode was `REQUIRED` but whose snapshot lacks the code is blocked with a reason, like any other evidence gap. Documents issued without a `controlling` block (all history) export with empty columns as today; no backfill.

### 4. Export column mapping

| Exporter | Cost center | Cost object | Format rule | Evidence |
|---|---|---|---|---|
| DATEV EXTF | `KOST1` (field 37) | `KOST2` (field 38) | Letters and digits only, regex `^[A-Za-z0-9]+$`, length at most `datev.costCenterMaxLength`: a new profile parameter, default `8`, range `1`–`36`, to be set to the length of the client's KOST system. Codes outside that are rejected; ACP never truncates. | **Evidenced** (read 2026-12-21). DATEV Developer Portal, booking batch: fields 37 and 38, pattern `[\w ]{0,36}`, the length must first be set in the KOST master data; all 125 fields are in the same order as `datev-format.constants.ts`. ACP is deliberately stricter than the pattern (no space, no underscore) because of error 12 below. DATEV Wissensplattform: Dok.-Nr. 9211383 (KOST1/KOST2 alphanumeric, 36 places); 9211381 (36 places only after the KOST system's cost-center length is raised, which can only go up; the special characters `$ & % * + - /` are listed for Belegfeld 1/2, not for KOST); 9264551 (Standard-BAB error 12: "maximal 8-stellig alphanumerisch ohne Sonderzeichen"); 1046187 (`#REW02329`: the cost center does not exist in the KOST master data). |
| BMD NTCS | `Kostenstelle` | none: ACP's current eleven-column MTF set has no cost-object column. BMD itself can import cost objects through an import schema; adding a column is a serializer change. Until then `cost_object_mode` stays `DISABLED` (§1). | Length per the Kanzlei's BMD import schema; empty when not set. | **Unverified.** No BMD-published MTF specification was found (see BMD feature spec). |
| RZL FIBU | `KOSTENSTELLE` (ACP draft) / `Kostenstelle` (Euro-Version column 14) | none in ACP's K/C/B draft. The Euro-Version has `Kostenträger` (column 31); it becomes available when the serializer emits it. Until then `cost_object_mode` stays `DISABLED` (§1). | Cost center: digits only, `1`–`9999999`, regex `^[1-9][0-9]{0,6}$`. Cost object (later): `1`–`999999999`, regex `^[1-9][0-9]{0,8}$`. No leading zeros, no `0` (empty instead). `rzl.costCenterLength`, when set, further fixes the exact length and its allowed range shrinks from 1–16 to 1–7. | **Evidenced:** RZL handbook *Datenimport Buchungen (Euro-Version)*, August 2026, column table (Kostenstelle `7n`, Kostenträger `9n`) and field notes. |

**Only on revenue bookings.** Cost center and cost object are written only on invoice and credit-note rows that post to a revenue account, including ACP's one-line rows that carry debtor and revenue account together, never on separate tax, debtor or payment rows. The RZL handbook states this for cost centers explicitly; DATEV and BMD follow the same rule unless the accountant asks otherwise.

Every mapping needs an accountant-approved fixture before it is enabled for an entity, the same gate ADR-0023 sets for the revenue mapping. Until then the entity's modes stay `DISABLED`, no codes are frozen and the columns stay empty.

### 5. Inventory ledger stays out of phase 1

`InventoryTransaction` (ADR-0002) gets no cost-center column in phase 1. The accounting export already contains valued stock corrections (`ADJUSTMENT` rows, AUT-1049) and purchase invoices (AUT-2430); in phase 1 both keep an empty cost center. The accountant assigns it after the import if needed. Phase 2, for these stock corrections and when a further consumer exists (internal consumption or stock valuation by cost center), covers the cost of `INTERNAL` work as well and adds a nullable, write-once `cost_center_code` stamped when the row is created for consumption-type movements only. It never joins live `CostCenter` rows. Recorded in the deferrals log.

### 6. Out of scope

Cost objects for `INTERNAL` work (phase 2, §5), manual cost-center override on a workshop order or invoice line, purchase invoices (`PurchaseInvoice` export), individual cost objects per order (for example used-car reconditioning), further dimensions such as business line or project, and an accounting brand code. Each is listed in the deferrals log with a trigger.

## Consequences

### Positive

- Exports can fill the cost-center columns from frozen evidence; historic exports stay byte-reproducible after renames or deactivations.
- No new generic engine; the change reuses the snapshot, readiness and issuance gates that already exist.
- Credit notes inherit the original controlling values without extra code.
- Default `DISABLED` keeps every existing tenant, fixture and test unchanged.

### Negative

- With `REQUIRED`, a missing rule blocks invoicing at the counter; with `OPTIONAL` too, a rule on a deactivated cost center does. Readiness must surface gaps before activation, and activation needs a checklist.
- Three new tables, one `NULLS NOT DISTINCT` index, a check constraint and new composite unique keys on `Site` and `CostCenter`.
- Cost objects are only available to tenants with split invoicing, and split invoicing cannot be turned off while an entity uses them.
- Changing the export profile can be refused until codes are fixed; this is deliberate, so no invoice freezes a code its export rejects.
- Each entity waits for its accountant's answers and fixtures. Documents issued before activation carry no codes and are not backfilled.

### Neutral

- Revenue accounts, tax logic and numbering are unchanged.
- The brand is frozen for reporting but not exported.
- History is not backfilled; reports show "ohne Kostenstelle" for older documents.

## Alternatives Considered

| Option | Pros | Cons |
|---|---|---|
| **Slim cost-center master data + frozen codes in `accounting_allocation`** | Matches ADR-0023; three concrete axes; small surface | New axes need a new ADR. **Chosen.** |
| Generic dimension set (dimension, value, immutable set with canonical hash, `dimension_set_id` on every document) | Arbitrary axes without migration | References still resolve live codes at export; large engine for three axes; violates ADR-0023's frozen-facts rule unless codes are frozen anyway |
| `cost_center_id` FK on documents and lines | Simple joins | Renames change history; export would resolve live data |
| Department / organization model first | Clean KSt derivation | No HR or org model exists; site + revenue group carries the same signal today |
| Derive cost center only at export time | No issuance change | Same live-resolution problem; past exports not reproducible |

## References

- [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0022](2026-08-31-site-operational-scope.md), [ADR-0051](2026-12-14-invoice-series-per-legal-entity.md), [ADR-0002](2026-04-12-ledger-based-inventory.md), [ADR-0032](2026-10-19-collective-workshop-invoice-sources.md)
- DATEV Developer Portal, booking batch: https://developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch (read 2026-12-21)
- DATEV Wissensplattform, Dok.-Nr. 9211383, 9211381, 9264551, 1046187: https://wissensplattform.apps.datev.de/help/document/{Dok.-Nr.} (read 2026-12-21)
- RZL handbook *Datenimport Buchungen (Euro-Version)*, August 2026: https://rzlsoftware.at/fileadmin/user_upload/PDF_Schnittstelle/RZL_FIBU_Import_Schnittstelle.pdf (read 2026-12-21)
- Feature specs: [BMD export](../02-Feature-Specs/Finance/bmd-accounting-export.md), [RZL export](../02-Feature-Specs/Finance/rzl-accounting-export.md), [DATEV export](../02-Feature-Specs/Finance/datev-accounting-export.md)
- Code: `apps/core-api/src/invoices/invoice-snapshot-v2.ts` (`accounting_allocation`), `src/invoices/invoice-snapshot-commit.service.ts`, `src/credit-notes/credit-note-snapshot.ts`, `src/finance/accounting-export/accounting-export-readiness.service.ts`, `src/finance/accounting-profile/accounting-profile.serializer-params.ts`
- Related spec: [Site brands and OEM dealer codes](../02-Feature-Specs/Platform/site-brands.md)

## Decided Points and Activation Gate

Decided:

- [x] Phase 1 has no manual override; a later line-level `override_cost_center_id` is additive (review 2026-12-21, deferred with trigger).
- [x] Individual cost object per order (for example used-car reconditioning) is phase 2; it brings its own numbering and lifecycle (review 2026-12-21, deferred with trigger).
- [x] DATEV `KOST2` carries the cost object; entities that only use `KOST1` keep `cost_object_mode = DISABLED` (review 2026-12-21).
- [x] DATEV `KOST1`/`KOST2` length and characters are evidenced from the DATEV Wissensplattform (§4). Their column positions (37 and 38) match the official field list.
- [x] `INTERNAL` has no cost-object code in phase 1; internal costs come with the stock movements in phase 2 (Product Owner, 2026-12-21).
- [x] Cost objects require split invoicing, guarded in both directions (Product Owner, 2026-12-21).
- [x] Valued stock corrections get a cost center in phase 2, not in phase 1 (Product Owner, 2026-12-21).
- [x] DATEV is the first format to use cost centers. The RZL export is rebuilt to the official Euro-Version as a separate change; cost objects for RZL follow with it (Product Owner, 2026-12-21).

Activation gate, open per legal entity:

- [ ] Accountant answers, plus one successful test import, before a mode leaves `DISABLED`:
  - DATEV: are `KOST1` (and `KOST2`) set up in the client's data, with which exact length, numeric or alphanumeric?
  - RZL: does the firm import through the native RZL FIBU interface (numeric, at most 7/9 digits) or through RZL's DATEV import?
  - BMD: what is the mapped column in the firm's import schema, what cost-center length does its cost accounting define, and is a cost-object import wanted at all?
  - All: cost codes only on revenue bookings (default above), or also on other rows?

**First DATEV entity, answers received 2026-12-21 through the Product Owner.** They are not yet release evidence: ADR-0023 requires a named reviewer, and the test import is outstanding. The client's cost-center list belongs in the entity's configuration, not in this record.

- `KOST1` and `KOST2` are set up, both with length 8. `KOST1` is numeric with four digits, `KOST2` alphanumeric. This fits the default `datev.costCenterMaxLength = 8`.
- Cost objects: `KD` (customer), `GAR` (warranty), `KUL` (goodwill). Vehicle and counter sales use `KD`, which is what `Invoice.cost_bearer = CUSTOMER` already yields.
- Cost centers follow site × revenue group, with a brand split in the workshop of one site and one fallback per site. The three rule levels in §2 cover this without a change.
- Revenue bookings only, credit notes repeat the codes of the original invoice: confirmed for phase 1. The firm asks for cost centers on purchase invoices and stock corrections in phase 2.
- Prerequisites found while checking the answers:
  - The client uses chart **SKR 51**; ACP allows only `SKR03` and `SKR04` for DATEV profiles (`accounting-chart-catalog.ts`). SKR 51 support is a separate change and blocks the activation of this entity.
  - New-vehicle sales are deferred (vehicle stock phase C), so new-vehicle cost centers stay unused for now.
  - Used vehicles sold under the margin scheme export only with the entity's margin switch on (AUT-369). The cost center belongs on the revenue row, not on the margin VAT row.
- Test batch: one workshop invoice with a brand cost center, one warranty and one goodwill invoice, one credit note, one purchase invoice and one stock correction, the last two with empty codes.

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | None yet |
| Milestone | — |
| Issues | — |
