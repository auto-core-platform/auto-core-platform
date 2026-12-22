---
title: "ADR-0054: Structured E-Invoicing (EN 16931)"
date: "2026-12-22"
status: proposed
deciders: "Product Owner, Engineering Team"
linear-project: ""
linear-milestone: ""
tags: [adr, finance, invoicing, en-16931, pdf, germany]
---

# ADR-0054: Structured E-Invoicing (EN 16931)

## Status

**Proposed** — 2026-12-22. Defines the outbound contract for [AUT-306](https://linear.app/auto-core-platform/issue/AUT-306) and the inbound boundary. Supersedes no ADR. This change documents the design only. It adds no schema, route, worker, entitlement or production approval.

## Context

A workshop must be able to issue one numbered document, deliver the format its buyer accepts and retrieve exactly what it sent after either party changes its master data. A failed PDF job can be retried. A missing buyer reference discovered after issuance cannot be repaired by editing a numbered invoice.

The German hybrid invoice's structured component is authoritative. ACP treats the original XML bytes as the binding invoice record and the visual part as a representation of the same frozen facts. Retain the intact structured part under § 14b UStG and applicable GoBD controls. ACP additionally retains the complete hybrid. Neither a PDF alone nor an XML reconstructed from current records satisfies this design. See [§ 14b UStG](https://www.gesetze-im-internet.de/ustg_1980/__14b.html) and the BMF letters on mandatory domestic B2B e-invoicing of 15 October 2024 (BStBl I p. 1320), 15 October 2025 (BStBl I p. 1806) and 15 October 2026. The 2025 letter addresses validation and the distinction between format, business rule and content errors. The 2026 letter supplements the rules on service descriptions in structured XML and embedded attachments.

### Repository baseline

Paths below are relative to [apps/core-api/src](../../../apps/core-api/src). The [Prisma schema](../../../apps/core-api/prisma/schema.prisma) and these services establish the starting point.

| Existing evidence | Gap to close |
|---|---|
| `LegalEntity.country_iso`, seller identity, address, tax and bank fields exist. `Customer.type` is PRIVATE or COMPANY. `buildCustomerSnapshot` already copies name, contact, VAT ID and address components. | Neither COMPANY nor a contact email establishes a recipient profile, a public buyer or a scheme-qualified endpoint. |
| `Invoice` stores site, legal entity, tax mode, snapshot and `pdf_archive_bucket/key/generation/sha256` metadata. `invoices/invoice-snapshot-v2.ts` builds v2. `invoice-snapshot-render.adapter.ts` projects it for rendering. | Quantity and unit price do not identify a BT-130 unit. The v2 builder has no complete versioned CII projection. ADR-0032's collective v3 is a separate prerequisite. |
| `credit-notes/credit-note-snapshot.ts` freezes `original_document.number` and `.date`. `CreditNote` has a snapshot, `pdf_storage_bucket` and `pdf_storage_key`. | Credit storage pointers lack the invoice archive's generation and digest guarantees. Neither model supplies the required XML and validation evidence set. |
| `PurchaseInvoice` has vendor references, `legal_entity_id`, document storage metadata and `document_sha256`. `purchase/purchase-invoice-document.service.ts` guards uploads by DRAFT status. | A replaceable draft attachment cannot serve as the retained inbound original. The model has no direct `site_id`. |

## Decision

### 1. Three ownership boundaries

1. **Invoicing core.** The owning service authorizes, locks, prices, calculates tax, allocates accounting dimensions, enforces fiscal locks, numbers and freezes the document. Preserve [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), [ADR-0051](2026-12-14-invoice-series-per-legal-entity.md) and [ADR-0052](2026-12-21-controlling-dimensions.md). No plugin, custom field, external validator call, object storage or delivery request runs inside the database transaction.
2. **Internal profile port.** Introduce a code-owned `EInvoiceProfileRegistry` analogous to `AccountingExportSerializerPort` and the DATEV, RZL and BMD registry in [finance/accounting-export](../../../apps/core-api/src/finance/accounting-export). Resolve an exact direction, profile, version, syntax and rule bundle. No fallback to latest. A pure outbound adapter takes an immutable candidate or committed snapshot and returns deterministic bytes or typed violations. A pure inbound parser takes an immutable receipt and returns a candidate plus findings. Neither has a database, network, clock or posting capability. Add syntax bindings and versions through registered adapters and fixtures. New tax semantics still require a core decision.
3. **Configuration and delivery.** Entitlement and activation belong to each LegalEntity, default OFF. Keep these switches separate from the seller's versioned compliance profile. Require both switches, an approved transaction class and an accepted recipient profile for structured output.

   - Record the approved scope, effective dates, review evidence and classification on the issuing LegalEntity. Apply `MANDATORY_EN16931` only to covered transactions. A covered obligation or an explicit recipient requirement blocks PDF fallback even when structured output is disabled. Neither DE plus B2B nor an Austrian seller alone establishes that obligation.
   - Under `EXEMPT_TRANSITIONAL`, preserve ordinary issuance where permitted. For the German transition under [§ 27(38) UStG](https://www.gesetze-im-internet.de/ustg_1980/__27.html), eligible 2025–2026 supplies can use the general window through 31 December 2026. For 2027 supplies, the ordinary PDF window through 31 December 2027 requires the issuing business's prior-calendar-year total turnover to be at most EUR 800,000. Require recipient consent to a conventional electronic PDF in either window. Check both supply and transmission dates. Do not extend an expired approval or infer turnover from ACP sales.
   - Preserve independently eligible Austrian and other out-of-scope flows. Resolve unclear obligations for review before issuing, without guessing a mandate or exemption. Freeze the applicable decision and evidence reference. Recheck eligibility before dispatch if a deadline has passed.

   Follow [ADR-0053](2026-12-22-extension-architecture.md) for out-of-process delivery. Persist an outbox event with commitment, then release delivery only after verified archival. Email dispatch, Peppol access points, fleet or group EDI and external DMS integrations run outside the core. Give each consumer explicit site and event grants, an idempotency key and an artifact reference. Never put invoice bytes in a general event feed.

### 2. German outbound profiles

Use one UN/CEFACT Cross Industry Invoice (CII) writer with separate syntax release bindings, context identifiers, code lists and validation packages. The following are pinned targets, not a claim that a particular release is still accepted by every recipient.

| Registry key | Contract | Delivered artifact |
|---|---|---|
| `ZUGFERD_EN16931` | ZUGFeRD 2.6 / Factur-X 1.10, EN 16931 profile, valid from 2027-01-04, default for eligible German B2B | PDF/A-3b containing exactly the archived CII as `factur-x.xml` |
| `XRECHNUNG_CII_3_0` | XRechnung 3.0.2 CII with EN 16931 and German BR-DE rules, for public buyers and enterprise contracts | Standalone XML. No compulsory hybrid or assumption that email satisfies a portal mandate. |

Reject MINIMUM and BASIC WL as EN 16931 invoices. A B2G profile does not authorize a delivery channel. Require a release-specific recipient test and approved legal eligibility matrix before enabling a seller. FeRD published ZUGFeRD 2.6 on 2 December 2026. It uses UN/CEFACT CII D25A-1 and remains backward compatible with D16B. For German invoices, ACP excludes the new gross invoicing elements in line with FeRD guidance and paragraph 19 of the BMF letter of 15 October 2026. Never silently change a pinned document.

### 3. First-class facts and mappings

The following new names describe proposed domain concepts. Reuse existing fields where present. Model defaults on the billed party, resolve authorized document overrides and freeze the effective values on the invoice. Do not infer the payer from the vehicle owner or ordering customer.

| Source | Required resolution |
|---|---|
| Seller and buyer | Reuse `address_street`, `address_zip`, `address_city`, buyer `address_country`, seller `country_iso` and `vat_id`. Validate legal names, country codes, identifiers, address completeness and contact requirements per profile. Reject ambiguous free text. |
| Recipient | Add an explicit billing classification `customer_type` (B2C, B2B, B2G) separate from CRM `type`, and `e_invoice_profile`. Freeze buyer `electronic_address` with scheme (BT-49) and seller endpoint with scheme (BT-34) where required. Validate schemes against the pinned list. |
| XRechnung seller contact | BG-6 (BR-DE-2) requires a contact point name (BT-41), phone (BT-42) and email (BT-43) under BR-DE-5 through BR-DE-7. Add a dedicated seller contact name. Validate the existing LegalEntity phone and email for this purpose. |
| XRechnung payment instructions | BG-16 (BR-DE-1) requires a structured means code (BT-81) and the data for that method. For SEPA credit transfer, require a valid IBAN as BT-84 even though the seller IBAN is optional in master data. Do not require a transfer account for unrelated methods. |
| References | Capture `buyer_reference` (BT-10, Leitweg-ID when required by the buyer), `purchase_order_reference` (BT-13) and required business process, payment and delivery facts. A PO number cannot substitute for a mandatory BT-10. |
| Lines | Resolve a typed quantity unit from the source line. Freeze source identity, decimal quantity, BT-130, price basis, allowances, charges, VAT category, rate and amounts. Reconcile line nets, tax subtotals, currency, rounding, prepayments and amount due with core totals. Do not recalculate commercial terms in the writer. |

Block XRechnung activation if required seller contact data or the instructions for an enabled payment method are incomplete. Recheck the selected method and seller data at issuance before numbering.

Use a closed versioned UN/ECE Recommendation 20 mapping. Proposed semantics are piece → H87, hour → HUR, minute → MIN, litre → LTR, kilogram → KGM and explicitly dimensionless unit → C62. Unknown, ambiguous or missing units block commitment. C62 is never a fallback. Preserve the mapping version and resolved code per line.

For workshop labour billed in Arbeitswerte (AW), require a versioned positive minutes-per-AW factor from the applicable labour schedule. Emit quantity as AW count multiplied by the factor in MIN. Keep the price per AW with a price base quantity of that same factor in MIN. For example, 3 AW at EUR 12 per AW with 5 minutes per AW become 15 MIN at EUR 12 per 5 MIN, preserving EUR 36 before adjustments. Freeze the original count, factor, schedule revision and conversion. Reject missing factors, unrepresentable precision or a line-net mismatch. Never assume one universal AW duration.

Only explicitly typed public facts enter the XML projection. No generic object spread, private accounting allocation, internal notes or automatic custom-field serialization. Under ADR-0053 §3 a printable field has no XML rights. If a PDF-only field would change invoice meaning, block that hybrid until a reviewed mapping exists.

### 4. Fail closed before numbering

Apply the same gate to sales finalization, workshop issue, vehicle sale and credit finalization. Cover `sales/invoice-finalization.service.ts`, `invoices/invoice-issue.helpers.ts`, the number allocation in `vehicle-stock/vehicle-sale.finalize.ts` and `credit-notes/credit-notes.service.ts`. Checking only `InvoiceSnapshotCommitService.prepareV2Snapshot` would miss an earlier allocation path.

1. **Preflight outside the commit transaction.** Read authorized facts and a non-binding preview of the next number without taking row or sequence locks or reserving a number. Build an immutable candidate including source revisions, issue date, fiscal context, seller compliance decision, recipient, references, units, tax and totals. Serialize once and run the complete pinned offline XSD and Schematron checks, including applicable BR-DE rules, exactly once per candidate. Bind the server-side result to the tenant, site, seller, draft version, input digest, preview, serializer and ruleset versions, and SHA-256 of the validated XML. Missing data, an unavailable bundle, timeout or rule failure stops before allocation. Never trust a client-supplied validation result.
2. **Atomic commit.** Reauthorize, resolve idempotent retries and lock the document, sources, seller, site and fiscal context in the owning service. A bounded, pure TypeScript gate checks draft state, eligibility, required facts, totals, mappings and the exact preflight binding against locked inputs. Check the current series candidate under the existing numbering guard before advancing it. On drift, release locks and start a fresh preflight outside the transaction. Only a matching candidate may call `generateInvoiceNumber` or `generateCreditNoteNumber`. Preserve the configured RE series per seller and year and tenant/year CN series. Assert the assigned number equals the preview, serialize deterministically from the locked facts and compare the final bytes with the validated bytes. Matching numbers alone are insufficient. Any discrepancy rolls back the counter, document and outbox. No JVM startup, validator process, Schematron pass or network call runs under lock. Never revalidate unchanged XML.
3. **Durable handoff.** Atomically persist the final number, versioned snapshot, content hash, XML digest, validation evidence and outbox work with the transition to FINALIZED or ISSUED. Freeze the complete serialization inputs and retain the exact XML bytes in durable private database staging in that transaction for publication under §7. Include new snapshot facts in the versioned hash contract. Upgrade validators, adapters and readers before enabling writers. Preserve legacy hashes. No historical enrichment from master data.
4. A worker can retry packaging or publication only. Reprints return archived bytes. If evidence is insufficient, refuse structured download. Never issue a replacement number or silently downgrade to a PDF.

### 5. Document-specific invariants

- **STANDARD invoices.** Emit BT-3 code 380. Support only approved German tax cases with complete validated evidence. The tax mode alone is insufficient.
- **CreditNote.** Use 381 for seller-issued corrections, never 389 (self-billing). Keep positive amounts and explicit credit polarity. Emit BG-3 from the one original's `original_document.number` (BT-25) and `original_document.date` (BT-26). Require both. Keep ADR-0023 quantity and amount caps, original tax treatment and credited source links. Reject mixed originals.
- **Collective workshop invoices.** Require [ADR-0032](2026-10-19-collective-workshop-invoice-sources.md) activation and immutable v3 source allocations. Preserve one seller, site, payer, currency and compatible tax group. Map each XML line ID to exactly one frozen order and its applicable vehicle and source line. Use permitted line references only. Never flatten distinct orders into one line or pick the first conflicting header reference. Split or reject an unrepresentable group.
- **MARGIN_SCHEME.** Block outbound structured invoices and credits before numbering in slice 1. Never translate them to STANDARD. Even a future approved writer must exclude `margin.cost_basis` and `margin.margin_tax` from all XML, including notes, attachments and extensions. An accountant must approve the category, VATEX treatment and country fixtures first.

### 6. One renderer and a separate packaging port

Keep [ADR-0007](2026-04-12-async-pdf-pipeline.md), `pdf-worker/pdf-worker.controller.ts` and the existing invoice and credit HTML renderers. Chromium's Playwright output does not establish PDF/A-3b conformance. Use a worker-only port with the existing rendered content, frozen assets and verified XML. First evaluate converting the Chromium output and embedding the XML. Attaching XML alone does not convert an arbitrary PDF to PDF/A-3b. If conversion fails the fixture suite, assess another AGPL-free converter or native PDF/A-3b generator behind the same port. Reuse the same frozen facts and layout contract. Keep ordinary PDFs on the existing HTML pipeline.

For the hybrid, embed fonts and an sRGB ICC output intent, write PDF/A identification and Factur-X XMP extension metadata matching profile, document type, filename and version. Associate `factur-x.xml` through the embedded file name tree and document AF array with `/AFRelationship /Alternative`. Extract it again and compare bytes to the canonical XML. Check the rendered identity, number, dates, lines, VAT and totals against the same snapshot. A mismatch prevents release.

No AGPLv3 dependency, executable or service in the SaaS pipeline, including AGPL Ghostscript. Require an audited dependency and asset license inventory. Select a permissively licensed or separately commercially licensed implementation only after the spike below.

**Mandatory gates.** Pin offline tool versions, rules, transitive schemas, code lists and checksums. CI runs KoSIT Validator with the matching XSD and Schematron configuration for each syntax and profile, including EN 16931 and BR-DE for XRechnung. Supply a separate FeRD-compatible configuration for Factur-X. Do not apply XRechnung-only restrictions to generic CII. Run veraPDF explicitly against PDF/A-3b for every hybrid fixture. Also verify XMP, file association and XML equality independently. Require passing positive fixtures and expected rule failures for negative fixtures. Missing tools or skipped profiles fail CI. Run full XML checks in preflight only. Verify packaging before release without repeating Schematron.

### 7. Immutable archive and access

Extend [ADR-0024](2026-09-27-legal-entity-document-branding.md) and `common/pdf/pdf-storage.ts` create-only publication to both invoices and credits. Store the exact XML and, for ZUGFeRD, the complete PDF/A-3b separately in private GCS. Persist per-artifact kind, tenant, site, seller, document identity, snapshot hash, profile version, bucket, key, `object_generation` and SHA-256. Keep validation evidence bound to each digest with tool and ruleset versions, timestamp, outcome, rule IDs and a hash of the protected report. Standard logs contain correlation IDs, statuses and rule IDs only.

Use deterministic identity keys and `ifGenerationMatch: 0`. After a lost acknowledgement, verify the existing generation, digest and document binding against durable expected evidence. Adopt an exact match. On mismatch quarantine and alert, never overwrite, delete or accept the latest object blindly. Persist the intended package digest before upload. A partially archived pair stays unavailable until every required artifact verifies. A retry resumes the missing step. Delivery retries reuse the same verified bytes.

Keep private staging bytes through pending, failed and quarantined publication. Cleanup is idempotent and allowed only after a generation-specific GCS read confirms the XML SHA-256 against the committed digest and the verified `object_generation` and digest are durably recorded. For hybrids require the complete verified pair first. A timeout, upload acknowledgement or staging age alone never authorizes deletion. Cleanup removes only the staging copy.

Apply [ADR-0013](2026-04-15-row-level-multi-tenancy.md) and [ADR-0022](2026-08-31-site-operational-scope.md) to reads, nested sources, jobs, validation reports, downloads and replays. Resolve ownership from the document. Recheck human site access or the worker's explicit grant. A key, site parameter or active-site switch cannot transfer ownership. Deny cross-scope lookups without revealing existence.

Before enabling writes, extend the [deletion policy](../../deletion-policy.md) to cover staged XML and its cleanup gate, archived XML, hybrid files, inbound originals, evidence and links. Require enforced retention and legal holds, restricted generation-specific reads and audited expiry under the approved schedule. Cancellation, erasure of mutable source data and deletion of a purchase draft must not cascade into retained evidence.

### 8. Inbound boundary

Archive the original supplier file before extraction, including the complete hybrid when received. Retain the embedded XML separately with provenance. Detect by content and validate ZUGFeRD, XRechnung CII or XRechnung UBL 2.1 using the corresponding pinned package. Disable external entity and network resolution. Bound file size, decompression, nesting and execution. Quarantine ambiguous payloads, conflicting invoice identities and failed validation.

Resolve tenant and authorized receiving context independently of XML claims. Validate the assigned LegalEntity and vendor. Authorize every PO and receipt at its persisted site. Preserve the existing purchase document scope. Deduplicate identical receipts by scoped digest and flag differing bytes for the same supplier invoice reference. Populate a `PurchaseInvoice` DRAFT only after validation. Record source, validation and PO matching outcomes separately. Surface quantity, price and tax differences for human review. Parsing never posts, pays or updates stock.

## Delivery sequence

1. **Outbound DE B2B (AUT-306).** Enable STANDARD single invoices, gated collective sources and 381 credits for both profiles. Require pre-number validation, immutable XML and applicable hybrid, scoped download, outbox email, KoSIT and veraPDF fixtures. Keep unsupported combinations closed. B2G channel approval is independent.
2. **Inbound.** Retain originals, parse hybrid CII and XRechnung CII or UBL 2.1, validate, match POs and prepare reviewed purchase drafts. Outbound support alone does not establish readiness to receive supplier invoices.
3. **Deferred extensions.** Apply the [re-entry gates](../.architecture/deferrals.md#structured-e-invoicing-adr-0054) for margin taxation, a Peppol provider, future XRechnung and EN revisions, ViDA reporting, Austrian ebInterface and explicit note mappings.

## Acceptance cases

| WHEN | THEN |
|---|---|
| A required buyer endpoint scheme, BT-10, unit mapping or validator bundle is missing on any commitment path | Neither allocator runs. The draft, counters and outbox remain unchanged. |
| A mandatory recipient requires an inactive or unsupported profile | Issuance fails without a PDF fallback. |
| A concurrent issue changes the preview or a source changes while preflight runs | Discard stale evidence and repeat preflight outside the locks. A successful unchanged candidate runs Schematron once and never under lock. |
| The allocated number differs or the same number produces different bytes | Roll back the counter, document and outbox together. |
| An eligible 2027 supply is transmitted in 2027 with consent, EUR 800,000 prior-year turnover and no buyer mandate | The transitional PDF route remains available with the feature off. EUR 800,001 or expiry disqualifies this exception. |
| An eligible Austrian sale has no recipient mandate | The German profile switch does not block ordinary issuance. |
| An XRechnung seller lacks BT-41 or the selected SEPA transfer lacks BT-84 | Block activation or stop before numbering if the data was removed later. |
| A line uses 3 AW at 5 minutes per AW | Emit 15 MIN with a 5 MIN price base and unchanged line net. A missing factor blocks allocation. |
| A STANDARD hybrid is packaged after a master-data edit | KoSIT and veraPDF pass. Extracted XML equals the archived bytes and visual totals match the frozen facts. |
| A printable custom field contains a sentinel value | The sentinel occurs in no XML element, attribute, note or attachment. |
| A margin invoice or its credit reaches issuance, or a serializer fixture contains private margin sentinels | Issuance is blocked before numbering. Projection tests find neither internal field nor sentinel in XML. |
| A partial credit has one valid original | BT-3 is 381, amounts are positive and BG-3 carries the original number and date. Missing references block CN allocation. |
| Two orders share a part number on a collective invoice | Distinct line IDs resolve to the correct order and vehicle allocations. Incompatible buyer references block the group. |
| A worker crashes after publishing XML but before publishing the hybrid | Retry preserves the XML generation and hash. No delivery occurs before pair verification. Different existing bytes cause quarantine. |
| The upload succeeded but generation or digest verification is missing | Staging survives cleanup. Only verified publication permits removal of the staging copy. |
| Another tenant or an unauthorized site requests a download or replay | No artifact, metadata or delivery is returned. |
| A valid supplier hybrid, standalone CII or UBL 2.1 arrives twice | Each syntax fixture yields one retained original and one linked draft with validation and PO status. No posting occurs. |
| A supplier file fails validation or conflicts with an existing reference | Preserve the receipt and findings for review. Do not overwrite or auto-post a draft. |

## Consequences

### Positive

A buyer and an auditor can retrieve the same evidence. Profile changes remain independent of pricing, posting and delivery retries.

### Negative

Preflight adds latency and can repeat under numbering contention. Hybrid publication requires two retained objects and recovery from partial uploads. Rule bundles and readers must remain available for historical evidence.

### Neutral

Existing PDF-only history and accounting exports retain their contracts. Any future API change follows [ADR-0010](2026-04-12-openapi-contract-first.md) and regenerates both contract artifacts.

## Alternatives Considered

| Option | Benefit | Decision |
|---|---|---|
| Validate only in the worker | Short transaction | Reject. Invalid numbered documents could escape. |
| Remote converter during issuance | Centralized upgrades | Reject. Network availability would control financial locks. |
| Second HTML renderer or AGPL Ghostscript | Independent PDF production | Reject. Duplicated layouts or prohibited licensing. |
| MIT/Apache packaging components or commercial SDK | Local conversion and embedding | Compare both in the same fixture spike. Require verified licenses and reproducible output. |

## Open decisions

- The [completed local spike](../02-Feature-Specs/Finance/structured-e-invoicing-spike.md) selects pikepdf/qpdf after Chromium and a separate prewarmed private KoSIT service for lock-free preflight. No commercial SDK is selected. Production remains gated on [Linux Cloud Run qualification and the full Factur-X 1.10 bundle](../02-Feature-Specs/Finance/structured-e-invoicing.md#mandatory-production-activation-gates). veraPDF runs in CI and release qualification only. The JVM-free PDF worker checks packaging metadata and re-extracted XML against the committed digest.

- Repeat the fixture suite on Linux with branded multipage invoices and credits with transparent ADR-0024 PNG logos, CSS opacity, rgba() colours, shadows and overlapping transparency groups. Require visual comparison, embedded fonts, ICC, XMP, exact XML extraction and veraPDF PDF/A-3b success. If AGPL-free Chromium post-processing fails, evaluate an alternative AGPL-free conversion or generation path behind the same port against the identical fixtures. Record the chosen component, license evidence and failure behaviour before deployment.
- Benchmark preflight time, lock duration and stale-preview retries separately under concurrent numbering. Set a preflight timeout and bounded retry budget. On exhaustion report a retryable conflict without committing. Prove non-reserving previews for each series, including year rollover, before activation.
- Product and tax advisers must approve recipient eligibility, transitional rules, retention schedules, tested profile releases and delivery channels per seller before activation.

## References

- [ADR-0009 — Sequential document numbering](2026-04-12-sequential-document-numbering.md) and the ownership and snapshot decisions linked above.
- [FeRD ZUGFeRD 2.6 / Factur-X 1.10 release package](https://www.ferd-net.de/publikationen-produkte/publikationen/detailseite/zugferd-26-deutsch), [XRechnung 3.0.2 specification and bundles](https://xeinkauf.de/xrechnung/versionen-und-bundles/) and [KoSIT configuration](https://github.com/itplr-kosit/validator-configuration-xrechnung/blob/master/docs/usage.md).
- [veraPDF validation profiles](https://site.verapdf.org/gui/) and [European Commission ViDA timeline](https://taxation-customs.ec.europa.eu/taxation/vat/vat-digital-age-vida_en).

## Linear Tracking

| Field | Value |
|---|---|
| Issue | [AUT-306](https://linear.app/auto-core-platform/issue/AUT-306) — structured outbound invoicing |
| Status | Proposed architecture. Implementation and release require separate approval. |
