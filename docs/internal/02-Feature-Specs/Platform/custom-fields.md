---
title: "Custom Fields and Invoice Snapshots"
date: "2026-12-22"
module: Platform
status: draft
linear-project: ""
linear-milestone: ""
tags: [feature-spec, platform, workshop, invoicing]
---

# Custom Fields and Invoice Snapshots

## Summary

Phase 1 of [ADR-0053](../../01-ADR/2026-12-22-extension-architecture.md) extends the existing customer and vehicle custom fields (AUT-1043, AUT-2191) to workshop orders, revisioned administration and invoice snapshots. A fleet operator can print two different vehicle references on one invoice and reproduce them after the fleet has been renumbered. This draft proposes implementation contracts. No feature or public API access is enabled by this document.

## User Stories

- An administrator defines a bilingual fleet reference once for the tenant and previews its print placement before publishing.
- A service adviser edits the reference alongside a vehicle without losing values another colleague has entered.
- A billing clerk can trace each printed reference to its original order, including on partial credits.

## Scope and permissions

Only active OWNER and ADMIN members manage definitions. Record access also requires the existing authenticated staff read or edit permission for the owning entity and its current state. Preserve all role, route and employee restrictions. No new access for demo, mechanic-only, public API, MCP or webhook consumers. Tenant context comes from authentication. Recheck the active site against the persisted workshop order site on every operation. Customer and vehicle identity remain tenant-wide. An inaccessible record cannot be discovered through a field endpoint.

Respect `Tenant.custom_fields_enabled`, existing purpose, personal data and retention metadata, Article 9 checks, erasure and field visibility rules. All fields are optional. Preserve authorized customer and vehicle search, columns, CSV and catalogue export. Do not expose drafts, archived values or internal keys through those paths. No new workshop list, search or export surface. No formulas, file uploads, arbitrary layouts, accounting mappings or required-at-transition policies. Warn administrators that printable fields are visible to document recipients.

## Definition and value contract

Keep the existing limits of **30 active definitions per tenant and entity**, **500 UTF-16 code units per text value** and **50 active options per select**. Add at most **5 printable fields per entity**. Under a shared tenant/entity lock, count the resulting active set on publication, reactivation and rollback. Replacing a revision counts once. Test long German and English PDFs before release.

Use existing `entity`, `key` and `sort_order` for entity type, field key and display order. Normalize field keys with the existing slug helper. Canonical field and new option keys match `^[a-z][a-z0-9_]{0,63}$`. Reject reserved object properties, internal keys and duplicates after normalization. Scope option keys to one definition. Never reuse published keys. Require DE and EN labels (60 units per field label, 100 per option label), explicit print opt-in defaulting to off and existing metadata validations in both languages.

| Type | New revisioned value writes | Frozen display |
|---|---|---|
| Text | Trim outer whitespace with JS trim. Treat empty or whitespace-only as clear. Reject remaining control characters and overlength values with 422. | Normalized plain text |
| Number | Require a finite JSON number with absolute value below 10¹² and at most three fractional digits in its shortest decimal representation. Reject excess precision with 422 without rounding. Normalize negative zero to zero. | Intl.NumberFormat with frozen format_locale, grouping on, 0 to 3 fractional digits |
| Boolean | Strict JSON boolean | Ja / Nein for de, Yes / No for en |
| Date | Valid YYYY-MM-DD calendar date | Shared calendar-date formatter using format_locale, without timezone conversion |
| Select | Stable key of an active option. Retired keys remain readable. | Frozen option label in document_locale |

Preserve zero and false. Keep existing accepted legacy inputs and stored values intact. Apply stricter normalization to new definitions and to explicitly migrated definitions only. Before enabling printing or migrating a legacy field, validate every retained value against the new contract, resolve option mappings and require both translations. Block incompatible activation with a remediation report. Never silently truncate, round, trim or clear existing data.

## Definition lifecycle

- One stable identity has nullable `active_revision_id` and `draft_revision_id`. Create a draft with no runtime effect. The first draft PATCH on a published definition copies the active revision, applies the patch and stores one draft. Later edits update that same draft. The active revision stays unchanged.
- Serialize mutations on the tenant-scoped definition and compare `expectedVersion` against its monotonically increasing version. Increment after every successful change, including discard. Stale edits return 409. Publish revalidates the draft, freezes it, switches the active pointer and clears the draft pointer atomically. Archive hides a published identity without losing its revision history.
- Discard removes only the unpublished draft. If never published, remove the empty identity and release the key in the same transaction. Otherwise preserve the active revision and key. Audit all changes without recording raw values.
- Phase 1 rollback copies a compatible published revision into a new draft for review and normal publication. Reject an existing draft conflict with 409. Never rewind history or restore old record values. Recheck current permissions, first use, retained values, options and limits on publish.
- Reactivate an archived definition only through `restore-draft` followed by `publish`. Archive requires a published identity with no pending draft (409 otherwise). Restoring or discarding a draft leaves the identity archived. Publication validates retained values and limits under the same locks as initial activation, then atomically clears the archive flag. A rejected publication preserves both archive status and draft. Direct unarchive and ordinary draft creation on archived identities return 409.

## Database Impact

| Table | Change | Migration |
|---|---|---|
| `custom_field_definitions` | Extend existing `(tenant_id, entity, key)` uniqueness with unique `(tenant_id, id)`, version, revision pointers and nullable `first_used_at`. Add `WORKSHOP_ORDER` to `CustomFieldEntity`. | Additive |
| `custom_field_revisions` | Tenant-safe definition FK, unique revision per definition, labels, type, ordered options, print flag, display order and publication metadata | New |
| `customers`, `vehicles`, `workshop_orders` | Reuse existing JSONB on customers and vehicles. Add non-null `custom_fields` defaulting to an empty object only on workshop orders. | Additive |
| Existing invoice and credit snapshots | Optional versioned printable sections. Legacy absence means no fields. Never rewrite issued documents. | Reader compatibility before writer activation |

Backfill existing definitions as published revision 1 with unchanged IDs, archive flags, order and legacy validation. Map legacy select strings to stable keys using a persisted one-to-one mapping. Keep legacy wire values only until the definition switches to canonical keys. Treat every pre-migration definition as type-locked because previous use may have been cleared. Keep revision pointers tenant- and definition-safe with composite foreign keys.

Value writers, including imports, acquire transaction-scoped row locks on the affected tenant definitions in ascending ID order before locking the parent. Choose the lock per definition from its monotonic first-use marker. Use `FOR SHARE` for a non-null `first_used_at` so edits to different parents can proceed concurrently. Reserve `FOR UPDATE` on the value path for a null marker. Choose before locking, never upgrade a shared lock in place. After any wait, re-read the locked state and validate against the current active revision. Publishing and archiving take `FOR UPDATE` on the same definition. Hold locks through commit or rollback.

In the same transaction as the first non-null write, set `first_used_at` with a tenant- and definition-scoped update guarded by `first_used_at IS NULL`. Skip this update entirely for an already marked definition. Never reset it on clear. Publication rechecks the marker before a type change. If publication wins, validate the incoming write against the new type. If the write wins, reject the incompatible publication. A failed write rolls back its marker.

Values follow their parent record's deletion, retention and erasure policy. Preserve legally retained snapshots independently. Update the [deletion policy](../../../deletion-policy.md) during implementation. Disable new writes and publication on rollback while retaining readers for snapshots already issued.

## API Contract Changes

Proposed internal routes below use the `/api` prefix. Regenerate OpenAPI and web types during implementation under [ADR-0010](../../01-ADR/2026-04-12-openapi-contract-first.md).

| Method and route | Contract |
|---|---|
| GET `/custom-fields/definitions?entity=…` | Preserve the current list shape. With administrative `includeDrafts=true`, include draft-only identities and return nullable `activeRevision`, optional `draftRevision` and `version`. Other readers receive only authorized published metadata. |
| POST `/custom-fields/definitions` | Administrator creates a draft with `mode=draft`. Return identity and version. |
| PATCH `/custom-fields/definitions/{id}` | With `mode=draft` and `expectedVersion`, create or update the single draft. |
| POST `/custom-fields/definitions/{id}/{action}` | Admin actions: `publish`, `archive`, `discard-draft`, `restore-draft`. Require expectedVersion and, for restore, a published revision ID of this definition. For archived identities, only publishing a restored draft reactivates the definition. Return updated state or 204 on identity removal. |
| POST collection, GET and PATCH detail for `/customers`, `/vehicles`, `/workshop/orders` | Extend existing authorized DTOs with optional `custom_fields: Record<string, string \| number \| boolean \| null>`. Keep existing entity guards and concurrency controls. |

Keep existing unversioned create, update and reorder semantics for legacy clients on unmigrated definitions, except direct reactivation via audited immediate publication with the same locks and checks. Reject conflicts with pending drafts (409). Preserve metadata omitted by older clients. Require explicit draft mode for new workshop definitions. Keep catalogue export on published metadata only.

Once a select is migrated or made printable, its option contract stays key-based even after printing is disabled or a revision is restored. Reject unversioned definition PATCH attempts to replace its options with label strings (409). For record writes, require an explicit key contract (`customFieldEncoding: "keys-v1"` alongside `custom_fields`) when supplying such a select. Reject legacy submissions with 409 even if a label happens to equal a key. Validate declared keys against the locked revision (422 for invalid choices). Never infer a key from a label. Omitted selects survive unrelated edits. Update readers, writers and imports before cutover.

Send only changed keys on PATCH. Parent permissions, state, site and concurrency guards take precedence even for field-only edits. The three current PATCH DTOs have no expectedUpdatedAt. Preserve workshop expectedSiteId where applicable. If a parent version precondition fails, return 409 without merging and retain dirty input for reload and reconciliation. Omission preserves a value. Explicit null clears an active value by removing its key. Reject a null map. Validate supplied keys against tenant, entity and current definition inside the write transaction. Merge against the latest locked row to preserve unrelated concurrent changes. Preserve hidden internal keys such as customer marketing flags without accepting client writes to them. A supplied archived field or retired option must exactly match a persisted value and type. Ignore that echo. Never allow recreation, modification or clearing of an archived field. An active selection may move from a retired option to a valid option or be cleared.

Reject malformed input with 400, invalid fields or activation limits with 422, stale revisions with 409 and inaccessible IDs with 404. Use stable localized error codes with field keys and no submitted values. Reject the whole mutation on validation failure. Preserve existing authentication and authorization responses.

## Print contract

Follow [ADR-0023](../../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0032](../../01-ADR/2026-10-19-collective-workshop-invoice-sources.md) and [document language rules](i18n-de-en.md).

Phase 1 prints the billed customer's fields on every new outgoing invoice with a billed customer, including parts counter sales and vehicle sales. For vehicle sales, print vehicle fields once from the explicit sold vehicle. A parts sale has no vehicle block. For anonymous sales omit the customer block. No inferred joins or new invoice origins.

1. At issue or finalization, resolve the billed customer and authorized source records in the committing transaction. Include only active printable fields with values. No source means no corresponding section. Never infer a vehicle from unrelated customer history.
2. Freeze customer fields once in the header. For a single or collective workshop invoice, freeze order and linked vehicle fields under each immutable order source identifier. Preserve source order. Within each order block group WORKSHOP_ORDER before VEHICLE, then sort each group by ascending sort_order and finally canonical key in ASCII order. Apply the same within-group ordering to the header and sold vehicle. Repeated keys on distinct orders remain separate. Preserve collective eligibility and feature gates.
3. Freeze source identity, field key, revision, document_locale, format_locale, resolved label, typed value, formatted text and order. For selections retain the option key and resolved option label, including retained labels for retired values. Resolve labels and booleans in the invoice language independently of the issuing operator. Use the shared document resolver's frozen `format_locale` for numbers and dates, independent of language. Today it supplies `de-AT`. When seller-specific profiles are supported, resolve the issuing LegalEntity's approved regional profile at issuance (for example `de-DE` for a German seller). Never hardcode separators or infer the region from UI language, customer address or a live seller profile on reprint. Escape plain text and paginate without truncation. Fail issuance atomically if a required source or printable label cannot be resolved.
4. Reprints use frozen content exclusively. Credits inherit the original header and only the credited source blocks unchanged, once per source. A credit against a vehicle sale also copies the original frozen sold-vehicle block unchanged when present. Never resolve current labels or add live data to legacy documents. No automatic mapping to structured invoices, accounting exports or tax calculations.

## UX Compliance

Use the shared settings tabs and a fixed **Zusatzfelder / Additional fields** section. Show active fields in stable display order. Render archived values read-only in history. Keep page actions top right. Use the existing 750 ms form autosave with Saving/Saved/Error states and InlineEdit on blur for isolated edits. Publishing and archiving require explicit, server-confirmed actions. Preserve unsaved input on conflicts and offer reload. Provide German and English strings.

Follow [ADR-0036](../../01-ADR/2026-11-02-frontend-interaction-rules.md) for registry actions, Cmd+K parity, motion and loading. Register mutation keys and classifications. Use tenant-aware query factories and existing record invalidations. Register definition changes in realtime sync and invalidate affected definition queries across sessions. Clear scoped caches on context changes.

## Component Design

| Proposed component | Responsibility |
|---|---|
| Settings / CustomFieldDefinitions | Draft editor, translation checks, print preview, publication and archival |
| Shared / CustomFieldsSection | Typed inputs, dirty-key collection and server validation errors |
| Invoice renderer / PrintableCustomFields | Render a frozen header or source block without live lookups |

## Requirements / Scenarios (WHEN/THEN)

Each ID names one planned regression test in the corresponding existing suite. Use parameterized cases for variants.

| Test ID | WHEN | THEN |
|---|---|---|
| CF01 API | Two tenants publish the same vehicle key | Each resolves its own metadata and cannot fetch the other's definition by ID. |
| CF02 API | A user switches away from an order's site | Detail and update deny access without exposing values. |
| CF03 API | A record editor without admin rights attempts publication | Access is denied and the active revision stays unchanged. |
| CF04 API | Two publications race for the final active or printable slot | Only one succeeds and the cap holds. |
| CF05 API | A request includes an unknown key, wrong type, 501-unit text or invalid option | The entire edit fails without modifying the parent. |
| CF06 API | A draft is published and a 500-unit text value saved | The value round-trips exactly and the draft was invisible before publication. |
| CF07 API | Overlapping PATCH requests pass parent guards, set different keys and explicitly clear a third | Both edits survive and only the explicitly cleared key disappears. |
| CF08 API | An older form echoes an unchanged archived value while updating another field | The edit succeeds and the archived value is preserved. |
| CF09 API | A caller sets, changes or clears an archived value | The write fails and history stays intact. |
| CF10 API | A used key is cleared and a type change or key reuse is attempted | The original identity and type remain protected. |
| CF11 PDF | A German UI issues an English invoice and option labels later change | Reprint retains the original English field and option labels, including the stable option key in the snapshot. |
| CF12 PDF | Two orders have different fleet numbers under the same key | One customer header and two distinct source blocks print in stable order. |
| CF13 Credit | Only the second order is credited after live values change | Original header and second frozen block appear unchanged, without the first block. |
| CF14 PDF | A legacy invoice lacks the section | Reprint adds no current values. |
| CF15 Web | A definition is archived in another session | The editor refreshes metadata without discarding unrelated dirty input. |
| CF16 API | A public client reads a record with custom fields | Neither values nor definitions appear in the response. |
| CF17 PDF | Maximum-length printable fields include zero, false and escaped text | Values appear intact across page breaks and private fields remain absent. |
| CF18 API | An admin edits a published label twice in draft mode | Only one draft exists. Readers see the original until publication switches revisions. |
| CF19 API | An admin discards a draft on a new or published definition | Only the never-published key becomes reusable. |
| CF20 API | An admin restores an older revision | It takes effect only after compatible republication with a new revision ID. |
| CF21 API | Two draft editors use the same expectedVersion | Exactly one succeeds. The stale edit returns 409. |
| CF22 PDF | Order and vehicle fields share sort positions | All order fields precede vehicle fields with ties resolved by key. |
| CF23 API | A field-only change fails a parent guard | The original guard error survives and no values or markers change. |
| CF24 PDF | German and English documents contain false, negative zero and 1234.5 under parameterized regional fixtures | Nein and No follow language. Zero is unsigned. Grouping and decimals match the frozen profile for both de-AT and a simulated de-DE profile. |
| CF25 API | A new field receives padded text, whitespace, an out-of-range number or excess precision | Text trims, whitespace clears and invalid numbers fail with 422. |
| CF26 PDF | A billed counter or vehicle sale is issued | Both print the customer header. Only the vehicle sale includes the sold vehicle. |
| CF27 API | First use races a type-changing publication in either lock order | An incompatible value and type never commit together. |
| CF28 API | An invalid key, duplicate normalized key or 51st active option is submitted | The invalid definition cannot be published. |
| CF29 Migration | Existing customer and vehicle definitions include date values, legacy options and hidden flags | Migration preserves values, visibility, search and export settings without enabling printing. |
| CF30 API | A write fails after marking first use | Both the marker and parent change roll back. |
| CF31 DB | One transaction holds a used definition while another edits a different parent using it | The second edit commits before the first releases its lock. An archive waits until both release it. |
| CF32 API | An admin restores an archived definition and attempts publication at capacity, then retries with capacity available | The first attempt leaves the draft archived and invisible. Only successful publication reactivates it. |
| CF33 API | A legacy client sends an option list or a record label after select migration, including a label identical to a key | The request returns 409. Options and stored keys remain unchanged. |
| CF34 Credit | A sold vehicle's fields change after issuance and the sale is credited | The credit reproduces the original frozen header and sold-vehicle block without a live lookup. |

## Testing Plan

Extend backend definition, record, issuance and credit suites for the named cases. Exercise actual persisted snapshots and rendered output. Add frontend component coverage for dirty keys and a two-session Playwright scenario for CF15. Check OpenAPI drift, interaction guards and bilingual PDF fixtures before enabling writes.

## References

[Extension Architecture](../../01-ADR/2026-12-22-extension-architecture.md) owns the extension boundaries. This specification supersedes no ADR.

## Linear Tracking

| Field | Value |
|---|---|
| Project | Unassigned |
| Milestone | Unassigned |
| Phase 1 | [AUT-4279](https://linear.app/auto-core-platform/issue/AUT-4279) |
| Migration and lifecycle | [AUT-4280](https://linear.app/auto-core-platform/issue/AUT-4280), [AUT-4281](https://linear.app/auto-core-platform/issue/AUT-4281) |
| Concurrent writes and API | [AUT-4282](https://linear.app/auto-core-platform/issue/AUT-4282), [AUT-4283](https://linear.app/auto-core-platform/issue/AUT-4283) |
| Settings and record UI | [AUT-4284](https://linear.app/auto-core-platform/issue/AUT-4284) |
| Snapshots, PDFs and credits | [AUT-4285](https://linear.app/auto-core-platform/issue/AUT-4285), [AUT-4286](https://linear.app/auto-core-platform/issue/AUT-4286), [AUT-4287](https://linear.app/auto-core-platform/issue/AUT-4287) |
