# Deferred Architectural Decisions

This log tracks **product and architecture debt we might actually build**. It is not a copy of the pragmatic-architecture framework documentation backlog.

Framework-meta items from 2025 (Phase 2B / 3B / 4B examples, README documentation tasks) were archived on 2026-08-18. They had no owner and were never reviewed monthly. See [`framework-archive-deferrals.md`](framework-archive-deferrals.md).

## Status Key

- **Deferred**: Decision to defer is active, watching for trigger
- **Triggered**: Trigger condition met, needs implementation
- **Implemented**: Feature has been implemented (moved to ADR)
- **Cancelled**: No longer needed or relevant

---

## Deferred Decisions

Existing active items: single-tenant restore (ADR-0013 / AUT-154) plus vehicle stock B/C/D (ADR-0016). Accepted Legal Invoicing follow-on deferrals are tracked separately below. Phase A (used buy → VIN stock → workshop prep → sell with margin VAT) is the only vehicle-stock work in scope until a B/C/D trigger below is met. Schema already reserves enums and FKs for B/C/D; unused hooks are **not** a reason to start those flows.

### Structured e-invoicing (ADR-0054)

[ADR-0054](../01-ADR/2026-12-22-structured-e-invoicing.md) scopes outbound and inbound delivery. The [Typst cutover](../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md) precedes hybrid packaging. Only the following capabilities remain deferred.

| Deferred capability | Reason for deferral | Re-entry trigger |
|---|---|---|
| MARGIN_SCHEME invoices and credits | No approved category or exemption mapping | Accountant approves country-specific EN 16931 tax category and VATEX fixtures. Prove internal cost basis and margin tax never enter XML. |
| Peppol | An access point needs separate onboarding and delivery evidence | Select an external provider and pass recipient, retry and acknowledgement tests with scoped outbox delivery. |
| XRechnung 4.0 and EN 16931-1:2026 | New rules must not reinterpret issued documents | Pin applicable published bindings, code lists and validator packages. Pass positive and negative fixtures and recipient tests for each new profile. |
| EU ViDA reporting (2030 cross-border milestone) | Reporting has its own scope and deadlines | Before the first affected transaction, confirm applicable national rules and test reporting, correction and receipt evidence separately from invoice delivery. |
| Austrian ebInterface | German CII fixtures cannot establish Austrian interoperability | Confirm a recipient requirement, approved syntax version, Austrian tax fixtures and delivery channel. |
| Explicit custom-field XML notes | PDF visibility alone grants no XML mapping | Approve a typed, versioned allowlist for a permitted note element, privacy review and negative leakage fixtures. No automatic mapping. |
| Optional synchronous counter print (autosign) | The compiler benchmark excludes the serving path | Demonstrate bounded end-to-end latency and isolation on Linux. Keep invoice and credit archive publication asynchronous. |

### Extension architecture (ADR-0053)

**Status:** Deferred under [ADR-0053](../01-ADR/2026-12-22-extension-architecture.md), accepted on 2026-12-26.

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
|---|---|---|
| Draft, preview and restore for custom field definitions | A saved change applies at once. Issued documents are frozen and the audit log keeps the history. | Dealers report wrong labels going live, or a policy starts to depend on field definitions. Migrate the current definition as revision 1. |
| Partner webhook endpoints | Endpoints serve the tenant's own systems. The link to an API key is not built. | A real partner needs events. Build the link, joint revocation and filtering by scope and site first. |
| Site-specific field activation and stricter local policies | Tenant-wide defaults keep access and precedence clear. | A multi-site rollout requires different visibility or stricter thresholds. Specify inheritance and test that sites cannot weaken mandatory rules. |
| Embedded external views | Declarative slots limit app UI to ACP controls. | A private integration needs an interactive view that slots cannot express. Review iframe isolation and the message protocol first. |
| Public app marketplace | Private installations avoid operating public review, distribution and support. | Repeated partner demand across tenants justifies an app review, support and revocation process. |

### Legal invoicing follow-ons (AUT-296 / ADR-0023)

**Status:** Deferred follow-ons — 2026-09-20; ADR-0023 accepted by Product Owner. Updated 2026-10-13 (AUT-369): margin-scheme export can be lifted per legal entity by an explicit, default-off switch; AT export stays on the RZL release gate. Accountant gates below are still open.

Baseline: [ADR-0023](../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md) and the two Finance feature specs. Owner: Product Owner with accountant input.

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
|---|---|---|
| [Deferred profiles and immediate print](#structured-e-invoicing-adr-0054) | Separate eligibility, interoperability and latency requirements. | Apply each capability’s re-entry trigger above. |
| CH/CHF and additional tax regimes | Current entity model is AT/DE; no validated Swiss, reverse-charge or exemption profile | First committed requirement for that country/regime; approve country fixtures before enabling |
| AT export activation (RZL profile) | AT documents export only through the RZL profile. Generation stays closed by the platform release gate, and margin-scheme documents have no approved RZL posting, so they stay blocked | Platform RZL release (AUT-368) and an accountant-approved RZL target-import fixture. Until then AT documents stay blocked with reasons and never reach a file |
| AR payments/refunds and physical returns | Commercial credits must not invent cash or inventory movements | Separate payment/return feature spec and ledger acceptance tests |
| Per-legal-entity RE series | Existing tenant/year series remains unique; changing it adds migration/collision work | Accountant or customer explicitly requires independent entity series |
| Credit-of-credit/debit corrections and document-level amount credits | Per-line quantity and net-amount credits (AUT-1348) and full margin reversal bound the state machine | Confirmed correction use case that cannot be represented; new immutable correction workflow approved |
| Inactive-site historical finance access | Active site membership is current authorization baseline | Required period includes inactive-site records; approve explicit historic-access policy before allowing export |
| Version-keyed margin legal wording | AT/DE margin wording resolves from code constants at render time, not from the document. The v2 snapshot already freezes `seller.country_iso` and `country_profile_version` (`legal-invoicing-v1`), which is sufficient for AT/DE selection (AUT-349, no snapshot change). A text change would alter re-rendered invoices and Stornorechnungen | Before any change to the AT or DE margin wording, or when historic margin text must come from the snapshot alone: add a new country profile version and a resolver keyed by it |
| AT/DE margin wording and fixture approval (ADR-0023 activation gate) | Margin wording and visual fixtures are built and tested (AUT-349), but the approval manifest is `PENDING`. AUT-369 lifts the margin export block per legal entity without waiting for it (Product Owner decision recorded in the AUT-369 brief, 2026-10-12: build best-effort) | Accountant approves the AT and DE margin wording and fixtures, with reviewer, date and evidence recorded, before `marginScheme` is enabled for any production legal entity |
| Margin-scheme export recipe review (AUT-369) | The best-effort recipe books the net sale to the mapped revenue account and the frozen margin VAT to the entity's `marginScheme.vatAccount`. Neither row carries a BU key. That is only sufficient if the mapped revenue account is not an automatic-tax account, and ACP does not check the DATEV chart. A margin line with a manual BU key is blocked. No accountant has reviewed the recipe, the VAT account or the DATEV import of these rows. Multi-line margin documents stay blocked | Accountant approves the recipe, the VAT account and a target-import check with matching net/tax/gross totals before `marginScheme` is enabled for any production legal entity. Keep the switch off until then |
| AT BMD export profile `ACP-BMD-AT-EUR-1` (AUT-351) | Serializer ships best-effort and disabled behind `ACCOUNTING_EXPORT_BMD_SERIALIZER_ENABLED` (default off). The layout is UNVERIFIED against BMD: no **BMD-published** MTF revision was retrieved (AUT-520 read third-party MTF notes only); remaining assumptions are listed in the BMD spec (A1 to A16). No tenant is enabled | BMD NTCS import documentation, or the firm's import definition, is obtained and checked against the spec's assumptions. A test import into a non-production BMD client matches gross, net and tax totals per tax key. The owner records that validation before the flag is considered for a non-production environment |
| BMD margin-scheme and manual BU export | Margin-scheme documents are blocked with `UNSUPPORTED_EXPORT_TAX_MODE`, and the BMD layout uses no DATEV BU keys. Either change needs an approved posting decision | Accountant approves a BMD margin posting fixture, or a client needs a BU-key mapping |

No follow-on is implicitly authorized by reserved fields or the accepted snapshot version.

### Document branding follow-ons (AUT-317 / ADR-0024)

**Status:** Deferred follow-ons — 2026-09-27; [ADR-0024](../01-ADR/2026-09-27-legal-entity-document-branding.md) accepted by Product Owner. Owner: Product Owner. Slice 1 is detailed in the [AUT-318 approved spec](../02-Feature-Specs/Finance/document-branding-and-letterhead.md).

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
|---|---|---|
| Extra layout presets and custom fonts | One code-owned preset and bundled font bound the initial render matrix; some letterheads are only approximated | Confirmed customer layout cannot fit the initial preset; approve render and legal-content fixtures |
| Franchise branding packs | Cross-entity distribution, overrides and governance add a separate lifecycle | Signed franchise requirement with explicit entity ownership and update policy |
| Workshop job-card reuse | Operational documents have different content and snapshot timing | Approved workshop specification defines authorization, content and freeze behavior |
| Credit-note branding | Must choose original-invoice versus current-entity appearance explicitly | Credit branding specification approved alongside immutable credit render fixtures |

Pixel-perfect arbitrary letterhead cloning, tenant React templates, structured e-invoice visual packs and vehicle/parts `Brand` styling are non-goals, not implicitly scheduled follow-ons.

### Single-tenant restore tooling

**Status**: Deferred
**Deferred Date**: 2026-08-18
**Category**: Infrastructure
**Priority**: High

**What Was Deferred**:
Productizing single-tenant logical restore: extracting one `tenant_id` from a Neon PITR / timestamp branch and selectively upserting it onto primary without rewriting other tenants. Draft scripts under `tools/tenant-restore/` and the playbook at `docs/internal/05-Runbooks/single-tenant-restore-playbook.md` are **not** a supported production path.

**Original Proposal**:
Systems Architect review of ADR-0013 (2026-04-18): design and document a logical backup/restore strategy (`pg_dump` with RLS or custom scripts) so a single workshop can be rescued without Cloud SQL / Neon PITR rolling back the entire platform. AUT-72 produced a playbook and draft scripts. AUT-154 required either a documented dry-run against a snapshot clone **or** an explicit deferral with measurable triggers.

**Rationale for Deferring**:
- Current need score: 4/10 (production is still effectively one live workshop; full-branch Neon PITR does not collide with another customer's writes)
- Complexity score: 8/10 (schema-driven FK purge order, forced RLS or per-table `WHERE` export, Neon timestamp branch, two-tenant dry-run, dump hygiene for global tables)
- Cost of waiting: Low while tenant count is 1; High the day a second production tenant has live data
- Draft tooling is **unsafe to run**: `purge-tenant-data.sql` omits current tenant-scoped tables; table-owner `pg_dump --enable-row-security` bypasses RLS and can dump every tenant
- PostgreSQL list-partitioning (`tools/partitioning/`) is **not rolled out** and must not be treated as a restore shortcut
- AUT-154 option B: honest "not productized" status beats shipping an undrilled runbook

**Simpler Current Approach**:
Neon point-in-time / branch restore of the **entire** database. Tenant-specific incidents require a DBA-reviewed manual extraction, not the draft scripts. Partition attach/detach is unavailable.

**Trigger Conditions** (Implement when **any** of the following is true):
- [ ] **Tenant count:** `SELECT count(*) FROM tenants WHERE is_active` on production is **≥ 2** and at least two of those tenants have live customer/workshop/invoice rows (full PITR then has cross-tenant blast radius)
- [ ] **Data size:** production `pg_database_size(current_database())` is **≥ 20 GiB**, **or** any one `tenant_id` has **≥ 1,000,000** rows in `inventory_transactions` or `invoice_items` (logical dump/purge then exceeds a short maintenance window)
- [ ] **Incident:** a production tenant-specific data-loss or corruption event occurs before the two triggers above (productize immediately; do not wait for count/size)

**Implementation Notes**:
AUT-171 completed the hardening items without triggering productization:
1. The generated manifest covers every mapped table with `tenant_id` except `tenants`, tenant-dependent FK children such as `labor_fitments`, and Prisma implicit join tables. It emits FK-safe purge order and nullable self-FK nullification.
2. `verify-tenant-schema.sql` reads `information_schema` and fails closed when live tenant tables or tenant-dependent FKs are outside the generated manifest. `verify-table-list.mjs` fails CI when checked-in SQL is stale.
3. Export uses per-table `COPY (SELECT … WHERE tenant_id = :'target_tenant_id')` (or parent joins for dependent/join rows). It does not use table-owner `pg_dump`; RLS is forced only in the retained clone-experiment SQL.
4. Export rejects cross-tenant parent links for single-column tenant FKs; dumps carry the source tenant UUID and are format-validated before restore. Purge and import run in one transaction.
5. Wrappers default to `DRY_RUN=1`, require exact `CONFIRM_TENANT_ID`, reject pooler URLs, and require `I_UNDERSTAND_CROSS_TENANT_BLAST_RADIUS=yes` for `neon.tech`.

When triggered:
6. Use a Neon timestamp branch (direct endpoint, not the pooler). Do not use `gcloud sql instances clone`.
7. Dry-run on a throwaway Neon branch with two tenants; prove the other tenant's row counts are unchanged.
8. Flip the playbook status from "not productized" to "runnable" and update this deferral to Implemented plus ADR-0013 consequences.
9. Do not depend on partitioning unless [postgres-tenant-partitioning-rollout.md](../05-Runbooks/postgres-tenant-partitioning-rollout.md) has actually shipped.

**Related Documents**:
- `docs/internal/01-ADR/2026-04-15-row-level-multi-tenancy.md` (ADR-0013 consequences)
- `docs/internal/05-Runbooks/single-tenant-restore-playbook.md`
- `docs/internal/05-Runbooks/postgres-tenant-partitioning-rollout.md`
- `docs/internal/.architecture/reviews/systems-architect-row-level-multi-tenancy.md`
- Linear AUT-72, AUT-154

**Last Reviewed**: 2026-08-18

### Vehicle trade-in (phase B)

**Status**: Implemented (AUT-443: allowance netting on the sale invoice; credit notes on trade-in invoices are refused until the credit engine supports negative lines)
**Deferred Date**: 2026-08-15
**Category**: Architecture
**Priority**: Medium

**What Was Deferred**:
Taking a customer's car as (part) payment on a vehicle sale and putting that VIN into used stock (`acquisition_kind = TRADE_IN`, `VehicleSale.trade_in_purchase_id`).

**Original Proposal**:
Incadea Sales Trade-In (table 5025442) linked to the vehicle sale, creating a used-vehicle purchase.

**Rationale for Deferring**:
- Current need score: 6/10 (explicit next phase after A)
- Complexity score: 6/10 (valuation, net-to-pay invoice, VIN reuse of buyer's car)
- Cost of waiting: Low if A leaves the FK and enum in schema
- Phase A VIN reuse on purchase already covers the hard identity problem

**Simpler Current Approach**:
Buy used cars via `VehiclePurchase` `DIRECT` only. Schema includes unused `TRADE_IN` and nullable `trade_in_purchase_id`.

**Trigger Conditions** (Implement when):
- [ ] Phase A used buy-stock-sell is live for a real tenant (not just schema/enums)
- [ ] That tenant needs to net a trade-in against a stock sale on **one invoice**

Do not start B because Incadea had the table, or because the unused FK exists.

**Implementation Notes**:
See ADR-0016 appendix and `vehicle-stock-trading.md` appendix B. Receive flips the buyer's existing VIN to `USED`. Invoice nets sale minus allowance.

**Related Documents**:
- `docs/internal/01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md`
- `docs/internal/02-Feature-Specs/Vehicle/vehicle-stock-trading.md`

**Last Reviewed**: 2026-08-18

### New vehicles from vendor (phase C)

**Status**: Deferred
**Deferred Date**: 2026-08-15
**Category**: Architecture
**Priority**: Medium

**What Was Deferred**:
New-car purchase orders from importer/vendor, `inventory_role = NEW`, standard VAT on sale, `ON_ORDER` before receive. OEM allocate/hold/factory options stay even later.

**Original Proposal**:
Incadea Vehicle Purchase with Vehicle Status New and standard posting groups.

**Rationale for Deferring**:
- Current need score: 5/10
- Complexity score: 7/10 if OEM pipeline is included; 4/10 for basic vendor PO
- Cost of waiting: Low — `NEW` and `STANDARD` tax_mode already on enums

**Simpler Current Approach**:
Used cars only (`USED` + `MARGIN`). v1 APIs must not write `NEW` or `STANDARD`.

**Trigger Conditions** (Implement when):
- [ ] Phase A is live for a real tenant
- [ ] A tenant sells **new** vehicles from a vendor/importer (not OEM factory hold)

Do not start C because the `NEW` enum exists. Do not include OEM allocate/hold in the first C slice.

**Implementation Notes**:
Reuse `VehiclePurchase` / `VehicleSale` / `Invoice.tax_mode = STANDARD`. Purchase writes `inventory_role = NEW`, `tax_scheme = STANDARD`. `ON_ORDER` when ordered but not received.

**Related Documents**:
- `docs/internal/01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md`

**Last Reviewed**: 2026-08-18

### Demo / company cars (phase D)

**Status**: Deferred
**Deferred Date**: 2026-08-15
**Category**: Architecture
**Priority**: Low

**What Was Deferred**:
Demo and company cars (`inventory_role = DEMO`): own use then sell, typically standard VAT.

**Original Proposal**:
Incadea Demo Vehicle status + demo posting group + Own Sale.

**Rationale for Deferring**:
- Current need score: 4/10
- Complexity score: 5/10 (own-use, tax on sale of former demo)
- Cost of waiting: Low — enum value reserved

**Simpler Current Approach**:
`STOCK_PREP` on `USED` stock covers prep; no demo role written in A.

**Trigger Conditions** (Implement when):
- [ ] Phase A is live; preferably C as well if demos start as new stock
- [ ] A tenant keeps cars for **own use** before retail sale
- [ ] Accountant has confirmed VAT treatment on demo disposal

Do not start D because `DEMO` is on the enum.

**Implementation Notes**:
Accountant must confirm VAT on demo disposal. Workshop can keep using `STOCK_PREP` (or a later `OWN_USE` purpose). Sale typically `STANDARD` VAT.

**Related Documents**:
- `docs/internal/01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md`

**Last Reviewed**: 2026-08-18

---

## Review Process

There is **no** monthly or quarterly ritual on this file — that review was not happening.

Re-read this log when:

- Opening or amending a vehicle-stock ADR or feature spec
- A tenant asks for trade-in, new-car PO, or demo/company cars
- Opening or amending ADR-0013, the restore playbook, or onboarding a second production tenant
- A trigger checkbox above is actually true

Then update status, or cancel the phase if the product dropped it.

**When a trigger is met**:

1. Set status to **Triggered**
2. Create or update an ADR (restore: ADR-0013; vehicle B/C/D: a phase ADR — do not silently grow ADR-0016's Phase A scope)
3. Plan implementation in the next milestone
4. After ship, set status to **Implemented**

---

### Watch voice capture follow-ons (AUT-517 / ADR-0030)

**Status:** Deferred — 2026-10-16. The Wear OS standalone contract is the proposed decision. The items below are not part of that contract.

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
| --- | --- | --- |
| watchOS client | AAC recordings are outside the current voice-note MIME allow-list, and a second store is a second client | A workshop standardizes on Apple Watch and a spec adds `audio/mp4` to the provider map with its own probes |
| Phone Data Layer companion | Core upload would depend on a phone the browser review does not use | A named bay has Wear OS watches that cannot reach the API except through a phone, and a spec accepts that second device |
| Grant refresh tokens | A 12 hour grant matches one shift. A refresh token is a long-lived secret on the watch | Mechanics regularly lose a recording because the grant expired mid-shift and re-pairing is not acceptable |
| Play production release | Internal testing is enough for the named devices | The device pass on Pixel Watch 4 and Galaxy Watch Ultra (2025) is written up and a release owner asks for a production track |

### Infinite-list follow-ons (ADR-0035)

**Status:** Deferred follow-ons — 2026-11-02; [ADR-0035](../01-ADR/2026-11-02-cursor-based-infinite-lists.md) accepted by Dejan Dosenovic. Owner: Product Owner with the relevant list-module owner.

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
|---|---|---|
| Filter-wide bulk selection and new server-side full exports | Scrolling retains explicit loaded-ID selection and existing export scopes; selecting all matches needs a separate execution/authorization contract | Approved follow-up defines selection versus execution time, exclusions, confirmation, renewed authorization, concurrency, partial failures and execution limits |
| Replacing offset for relation, calculated or relevance sorts | Existing sorts remain usable; denormalization and relevance truncation are not part of the pilot | Equivalent replacement approved per endpoint/sort, supported by query plans and consumer/test migration |

### Frontend interaction follow-ons (ADR-0036)

**Status:** Deferred follow-ons — 2026-11-02; [ADR-0036](../01-ADR/2026-11-02-frontend-interaction-rules.md) accepted by Dejan Dosenovic. Owner: Product Owner with frontend and affected API-module owners. These capabilities remain outside the accepted implementation scope until their re-entry triggers are met.

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
|---|---|---|
| General entity-version/event protocol | Existing invalidation signals do not need ordered row payloads; individual Undo endpoints still need atomic versions | An approved consumer needs direct ordered event application and defines revisions for writes, responses, deletes and reconnect |
| Broader delete restoration | Entity-specific deletion/retention rules remain usable; no global soft-delete migration | An approved entity lifecycle change defines restore authorization, conflicts, retention and deletion-policy amendments |
| Durable multi-step or cross-device Undo history | One in-memory eligible action plus ordinary inverse registry actions meets the initial scope | Observed workflows require retained history and a reviewed contract defines storage, expiry, privacy and concurrency |

### autoscan task list follow-ons (ADR-0044)

**Deferred on 2026-12-11.** Supplier-first receiving (`GetVendorSummaries`), generic parts picking lists and packing wait until a pilot needs one of those workflows and confirms its ACP source documents and permissions. The [autoscan task spec](../02-Feature-Specs/Inventory/scanner-task-lists.md) covers the existing warehouse modules and tyre hotel picking. Branch supply follows its [existing implementation issue](https://linear.app/auto-core-platform/issue/AUT-1207/as-6b-branch-supply-on-the-scanner-implementation-to-be-cut-after).

### Controlling dimension follow-ons (ADR-0052)

**Status:** Deferred follow-ons — 2026-12-21; [ADR-0052](../01-ADR/2026-12-21-controlling-dimensions.md) accepted by the Product Owner. Owner: Product Owner with accountant input.

| Deferred capability | Reason / cost of waiting | Re-entry trigger |
|---|---|---|
| Cost-center code on `InventoryTransaction` | The export already books valued stock corrections (AUT-1049), without a cost center in phase 1; the ledger write path stays untouched until revenue cost centers have proven themselves | An accountant needs the cost center on stock corrections, or internal consumption is booked by cost center; then a nullable write-once code on consumption rows only |
| Cost object for `INTERNAL` work | Internal work gets no invoice, so an invoice-based export never carries it; allowing a code would be dead configuration | Same trigger as the stock-movement cost center; internal consumption gets a booking path |
| Manual cost-center override per order or line | Deterministic rules cover the standard case; an override needs audit and permission design | Product owner confirms advisors must rebook lines before issuance |
| Cost centers on purchase invoices | Purchase-invoice export has its own allocation path | Accountant asks for expense cost centers in the export |
| Individual cost object per order (for example used-car reconditioning) | Cost bearer mapping covers customer, warranty and goodwill | A customer needs per-vehicle or per-order cost objects in the FiBu |
| Further dimensions (business line, project) and an accounting brand code | Three axes cover DACH dealer controlling today; brand is frozen for reporting only | A concrete report or export column needs the axis; decided in a new ADR |

### DATEV chart SKR 51 (Kfz trade)

**Status:** Deferred — 2026-12-21, Product Owner. Not part of ADR-0052.

**What was deferred:** `SKR51` as a third DATEV chart next to `SKR03` and `SKR04` (`accounting-chart-catalog.ts`), including account suggestions and the EXTF header check.

**Reason:** No client uses it yet. An entity with SKR 51 cannot be set up correctly until this exists.

**What fits ADR-0052 and what does not:** A client-specific cost-center scheme works, because `datev.costCenterMaxLength` allows up to 36 characters. The official Kfz template does not work with the ADR-0052 rules alone. It packs five attributes into one cost center: brand, site, origin, sales channel and cost object ([Dok.-Nr. 9211454](https://apps.datev.de/help-center/documents/9211454)). The templates have 8 digits, or 12 with drive type; 10-digit codes from a DMS are converted on import ([Dok.-Nr. 1036093](https://apps.datev.de/help-center/documents/1036093)). Its "Kostenträger" is the vehicle model, not customer, warranty or goodwill. ACP has no rule axis for origin, sales channel, model or drive type.

**Re-entry trigger:** A client books with SKR 51. If the client uses the official template, the extra axes need a new ADR first.

## Metrics

Reset 2026-08-18. Counts below are **product deferrals only**. Twenty-two framework-meta items were archived that day and are not in these numbers.

| Metric | Value | Notes |
|--------|-------|-------|
| Total deferrals | 4 | Single-tenant restore + vehicle stock B / C / D |
| Active deferrals | 4 | Currently deferred |
| Triggered awaiting implementation | 0 | Need to address |
| Implemented | 0 | Were eventually needed |
| Cancelled | 0 | Were never needed |
| Average time before trigger | — | None triggered yet |
| Hit rate (implemented/total) | n/a | Reset; nothing from this log has shipped |

**Target**: < 40% hit rate (most deferred things remain unneeded, validating deferral decisions)

---

## Template for New Deferrals

Add only product or architecture debt we might actually build. Use the format in `.architecture/templates/deferrals.md`. Do not copy framework documentation tasks into this file.
