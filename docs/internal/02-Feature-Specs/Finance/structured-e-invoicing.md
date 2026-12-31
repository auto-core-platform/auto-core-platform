---
title: "Structured E-Invoicing — outbound German invoices and credits"
date: "2026-12-22"
module: "Finance / Sales / Workshop / Vehicle Stock"
status: draft
linear-project: "https://linear.app/auto-core-platform/project/legal-invoicing-and-accounting-export-e2ee5c7e7695"
linear-milestone: ""
tags: [feature-spec, finance, en-16931, invoicing]
---

# Structured E-Invoicing — outbound German invoices and credits

## Summary

Slice 1 of [ADR-0054](../../01-ADR/2026-12-22-structured-e-invoicing.md) extends the [legal invoicing contract](legal-invoicing-and-credit-notes.md). Issue one STANDARD document, prove its XML before assigning a number and deliver the exact archived artifact. A failed delivery never changes the financial document. This draft specifies proposed fields and routes. It authorizes no activation.

Use the [measured spike](structured-e-invoicing-spike.md) to separate offline validation from numbering and PDF packaging. The target release is ZUGFeRD 2.6 / Factur-X 1.10 EN 16931 from 2027-01-04, or XRechnung 3.0.2 CII with BR-DE. Both require approved versions and recipient fixtures. Keep existing eligible PDF flows. OCR, UBL output, Peppol, Austrian ebInterface, margin taxation, public APIs and generic note mappings are outside this slice. Received supplier invoices are described under [Inbound supplier invoices](#inbound-supplier-invoices-aut-4301).

## User Stories

- A finance administrator records the seller's eligibility and sees missing contact, payment and activation evidence before staff attempt issue.
- A service adviser selects the billed party, corrects the buyer reference and understands why a PDF is or is not permitted.
- Accounting downloads the same bytes after a master-data edit, verifies a partial credit against its original and can retry a failed delivery without a second invoice.
- Support sees a failed rule ID or pending publication without exposing customer XML.

## Requirements / Scenarios (WHEN/THEN)

The IDs follow the ADR table. Extend the existing suite for each owning path with one parameterized test per row.

| Case and owner | WHEN | THEN |
|---|---|---|
| EI01 · AUT-4295 | A required buyer endpoint scheme, BT-10, unit mapping or validator bundle is missing on any commitment path | Neither allocator runs. The draft, counters and outbox remain unchanged. |
| EI02 · AUT-4289 | A mandatory recipient requires an inactive or unsupported profile | Issuance fails without a PDF fallback. |
| EI03 · AUT-4295 | A concurrent issue changes the preview or a source changes while preflight runs | Discard stale evidence and repeat preflight outside the locks. A successful unchanged candidate runs Schematron once and never under lock. |
| EI04 · AUT-4295 | The allocated number differs or the same number produces different bytes | Roll back the counter, document and outbox together. |
| EI05 · AUT-4289 | An eligible 2027 supply is transmitted in 2027 with consent, EUR 800,000 prior-year turnover and no buyer mandate | The transitional PDF route remains available with the feature off. EUR 800,001 or expiry disqualifies this exception. |
| EI06 · AUT-4289 | An eligible Austrian sale has no recipient mandate | The German profile switch does not block ordinary issuance. |
| EI07 · AUT-4292 | An XRechnung seller lacks BT-41 or the selected SEPA transfer lacks BT-84 | Block activation or stop before numbering if the data was removed later. |
| EI08 · AUT-4293 | A line uses 3 AW at 5 minutes per AW | Emit 15 MIN with a 5 MIN price base and unchanged line net. A missing factor blocks allocation. |
| EI09 · AUT-4298 | A STANDARD hybrid is packaged after a master-data edit | KoSIT and veraPDF pass. Extracted XML equals the archived bytes and visual totals match the frozen facts. |
| EI10 · AUT-4293 | A printable custom field contains a sentinel value | The sentinel occurs in no XML element, attribute, note or attachment. |
| EI11 · AUT-4293 | A margin invoice or its credit reaches issuance, or a serializer fixture contains private margin sentinels | Issuance is blocked before numbering. Projection tests find neither internal field nor sentinel in XML. |
| EI12 · AUT-4296 | A partial credit has one valid original | BT-3 is 381, amounts are positive and BG-3 carries the original number and date. Missing references block CN allocation. |
| EI13 · AUT-4297 | Two orders share a part number on a collective invoice | Distinct line IDs resolve to the correct order and vehicle allocations. Incompatible buyer references block the group. |
| EI14 · AUT-4299, synthetic hybrid | A worker crashes after publishing XML but before publishing the hybrid | Retry preserves the XML generation and hash. No delivery occurs before pair verification. Different existing bytes cause quarantine. |
| EI15 · AUT-4299 | The upload succeeded but generation or digest verification is missing | Staging survives cleanup. Only verified publication permits removal of the staging copy. |
| EI16 · AUT-4300 | Another tenant or an unauthorized site requests a download or replay | No artifact, metadata or delivery is returned. |
| EI17 · AUT-4302 | The same hybrid, CII or UBL invoice of a known supplier is received twice | One receipt and one draft purchase bill with the order lines found. Nothing is posted, paid or booked to stock. Test: `apps/core-api/test/aut4302-supplier-e-invoice-drafts.e2e-spec.ts`. |
| EI18 · AUT-4301 | A received invoice fails a rule, or reuses the reference of an earlier one with other bytes | The receipt goes to `NEEDS_REVIEW` with a finding. The original stays, the earlier receipt is unchanged and nothing is booked. Test: `apps/core-api/test/aut4301-supplier-e-invoice-receipts.e2e-spec.ts`. |
| EI19 · AUT-4542 | A collective counter invoice holds delivery notes of several days, or a line that cannot be written | Each XML line has its own delivery day and delivery note number, and the totals per VAT rate equal the PDF. A line without a unit code or with a rate that is not approved stops issuing before a number is used. |

### Eligibility and precedence

Resolve the persisted document site, its seller, the effective billed customer and the authorized transaction class. Recheck active membership and the relevant document permission. Enforce seller and tenant isolation even for background operations. Neither a request parameter nor a vehicle owner overrides the payer or seller.

1. For a transaction covered by MANDATORY_EN16931 or an explicit recipient requirement, require an approved structured profile. Reject unsupported mandatory cases even when the switch is off. No automatic fallback or downgrade after a failed validation.
2. Apply EXEMPT_TRANSITIONAL only inside its reviewed scope. Check supply and transmission windows, recipient consent for a conventional PDF and the issuing business's approved prior-year threshold evidence for 2027. At dispatch recheck the effective deadline. If the window has closed, hold delivery for review. Never rewrite a committed snapshot.
3. Preserve independent out-of-scope flows. An unknown classification on a potentially covered transaction requires review. An explicit buyer requirement wins over a general exemption. Entitlement, activation, country, effective date and acceptance are separate gates.
4. Only an authorized administrator enables a tested seller/profile/version. Reject incomplete BG-6, payment setup, missing evidence or mixed versions. A draft can remain incomplete. Every issue path repeats the effective checks.

### Content contract

| Input | Resolution |
|---|---|
| Identity and references | Freeze seller and billed buyer structured addresses, country, VAT and applicable tax identifiers, BT-34/49 endpoint and scheme, process ID, BT-10 and BT-13. Validate XRechnung seller BT-41/42/43 and payment code BT-81 with method-specific account data including BT-84 for SEPA transfer. No inference from ordinary email or display names. |
| Lines and money | Freeze typed lines, descriptions, quantity, unit, price base, allowances, charges, supply dates, tax category, rate and amounts. Reconcile net, VAT buckets, prepayment, rounding and payable totals to core decimals. No German gross-invoice extensions. No inferred tax exemption. |
| Units | Versioned mapping H87, HUR, MIN, LTR, KGM and explicit C62. For AW, freeze schedule ID/revision and positive decimal minutes per AW. Convert quantity and price base together. Reject precision loss and unexplained totals. |
| Origin | 380 for invoices, 381 for positive seller credits with one BG-3 number and date. Preserve original immutable allocations and remaining quantity checks. Block unsupported originals before CN allocation. A collective v3 line requires one authorized order allocation and applicable vehicle ID. Keep [collective activation](fleet-monthly-collective-invoicing.md) independent. |
| Public projection | Only typed allowlisted facts enter CII. Omit internal notes, custom fields, accounting allocations and every margin field. Reject margin mode before serialization. No automatic conversion of PDF-visible data. |

### Renderer prerequisite and license boundary

[ADR-0055](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md) governs every renderer. AUT-4291 coordinates three separately reviewed implementation PRs. Close it only after AUT-4318 → AUT-4319 → AUT-4320 and their acceptance evidence. No hybrid job runs until the entire catalog, all three previews and the direct callers have moved, the browser-free image passes its negative dependency guard and immutable historical reads pass. The three sub-issues sit under the existing eleven top-level Slice 1 issues. Numbering and XML work may proceed independently. Evidence and open items: [acceptance record](typst-cutover-acceptance.md).

| Phase and PR | Acceptance evidence |
|---|---|
| A · [AUT-4318](https://linear.app/auto-core-platform/issue/AUT-4318) Foundation | Keep Playwright and existing routes. Build the baseline harness. Pin Typst 0.15.1 by platform digest, strict JSON and isolated root, denied network, hard timeout, shared modules, standard-v1, font and ICC hashes. Prove injection and isolation controls. Merged in #3536. |
| B · [AUT-4319](https://linear.app/auto-core-platform/issue/AUT-4319) after AUT-4318 | Switch all seven worker endpoints, the direct callers and the invoice, estimate draft and branding previews to Typst in the candidate. Ship the toolchain in the `api` image and change the [preview responses](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md#synchronous-renders-and-previews) from HTML to PDF. Include v1/v2 and v3 if available. Require a Typst fixture before future collective v3 activation. Every ADR-0055 inventory row and preview passes localized visual and text fixtures including long fields, signatures, transparent logos, legacy snapshots and an unchanged historical archive. Record layout approval. |
| C · [AUT-4320](https://linear.app/auto-core-platform/issue/AUT-4320) after AUT-4319 | Release the candidate only after cleanup. Remove browser code, runtime packages, headless shell, browser-only OS dependencies and backend Docker/CI setup. Assert no transitive browser or binary in either image. Pass G1 rendering. Keep apps/core-web/e2e and frontend Playwright untouched. |
| D · [AUT-4298](https://linear.app/auto-core-platform/issue/AUT-4298) after AUT-4320, AUT-4291 and AUT-4296 | Package and verify Factur-X hybrids on the browser-free worker. Pass G1 packaging. Enforce G1–G3 before activation. |

**Release inventory.** [Typst 0.15.1](https://github.com/typst/typst/blob/v0.15.1/Cargo.toml) Apache-2.0, pikepdf 10.18.5 MPL-2.0, qpdf 12.4.2 Apache-2.0, CPython 3.13.6 PSF-2.0, factur-x 7.10 BSD-3-Clause, acp-sans-v1 Noto Sans 5.2.7 OFL-1.1 and Typst’s embedded sRGB v4.2 CC0-1.0. The [dependency and asset inventory](structured-e-invoicing-spike.md#license-and-asset-inventory) includes measured hashes, native and transitive notices and separate test tools. Require zero AGPLv3 components and no proprietary fallback fonts. Block deployment until the actual Linux SBOM, notices, qpdf version discrepancy and hashes are reviewed.

### Cloud Run execution boundaries

| Service | Resource and execution contract |
|---|---|
| `pdf-worker` | 1 vCPU and **1 GiB**; 512 MiB was too small on Cloud Run ([measurement](../../01-ADR/2026-12-22-unified-typst-pdf-pipeline.md#worker-memory-on-cloud-run-2026-12-25)). Start at `concurrency = 1`. Measure 2 and higher under G1 before enabling parallel jobs. Typst exits before pikepdf/qpdf runs for that job. No browser, JVM, KoSIT sidecar or per-document veraPDF call. |
| `core-api` | Deployed today with 1 vCPU, 2 GiB and `concurrency = 40`. Renders purchase orders, stock transfers, weekly reports and previews in the request, at most one compile per instance until G1 supports more. No archived document, packaging or browser. |
| Private KoSIT validator | Separate Cloud Run service, initially 1 vCPU, 1 GiB, `concurrency = 1`, one validation thread, `-Xmx512m` for the three rule bundles, `-XX:ActiveProcessorCount=1`, `-XX:+UseSerialGC`. Production `min-instances >= 1`. The cold CLI took 18.253 s. Load the pinned rules and pass a known validation probe before readiness. Reject traffic while warming. Keep schema, code-list and Schematron resolution offline. |

Only the `core-api` service identity may invoke the validator during lock-free preflight. Use internal ingress with a verified internal route, disable unauthenticated invocation and grant `roles/run.invoker` only to that identity on this service. Require a Google-signed OIDC ID token with the validator service URL as audience. Reject missing or mismatched tokens. Neither browser clients nor workers have invocation rights. No public raw daemon port. Use the [Cloud Run service identity contract](https://docs.cloud.google.com/run/docs/authenticating/service-to-service).

The internal request carries candidate bytes, SHA-256, requested profile and version. The response carries `decision`, `xmlSha256`, `profileCode`, `profileVersion`, `validatorVersion`, `bundleVersion`, `bundleSha256`, `reportSha256` and sanitized findings. Report the bundle actually loaded. Bind all returned versions and digests to the candidate in core-api. Reject missing or mismatched evidence before allocation. Enforce a **3,000 ms total caller deadline per attempt**, including queuing and transport. Bound server execution to the remaining deadline and recycle a stuck validator. No retry on timeout. A warm minimum cannot eliminate all cold starts.

### Preflight and commitment

**Preview.** Resolve facts through tenant- and site-scoped reads outside the commit transaction. Use one immutable candidate with a captured date, seller, source versions, effective policy, canonical inputs and predicted BT-1. Read existing settings without invoking the settings initializer. Require configured numbering before first structured issue. Never update `next_invoice_number`, upsert a sequence or reserve a number during preview.

| Path | Candidate number |
|---|---|
| New RE | Resolve site time zone and allocation instant as in `generateInvoiceNumber`. Use seller prefix and tenant/seller/year counter. If the prefix lacks `{YYYY}`, use sequence year 0. Read current + 1 or 1 for an absent counter. Use the existing formatter. |
| Existing legitimate RE on issue | Preserve the already assigned number only where the current issue contract permits it. Recheck under lock. Never call the allocator twice. |
| CN | Derive the calendar year from the credit date in the persisted site time zone. Use tenant and year only. Format CN-YYYY with at least four counter digits. |

Serialize deterministic UTF-8 bytes and hash them. Run the exact pinned offline XSD and Schematron package once per candidate on a warm isolated validator. Bind the server-side result to the complete draft and source digest, revision set, profile, bundle checksum, effective site, seller, actor authorization context, preview number and XML hash. Never accept a client assertion of validity. Validation failures expose stable field paths and rule IDs. Warnings require a versioned allowlist. Catch timeout, missing scenarios and failed reports before opening the commit transaction.

**Commit.** A retry first resolves an existing idempotency record within the caller's scope. Reauthorize and lock the owning document and sources in the existing domain order. Recheck draft state, order eligibility, fiscal lock, buyer, totals and profile. Under the existing RE settings lock, re-read settings after acquiring the lock. Never write a stale prefix back as a lock operation. For CN serialize by tenant/year even when no counter exists, using a transaction-scoped key shared by every CN writer. An absent row cannot be protected by SELECT FOR UPDATE alone. Check the current preview before advancing. Recheck any boundary crossed since preview, including year rollover.

The TypeScript gate and serializer are local and deterministic. Assign the actual number in the transaction, assert equality and compare final bytes with validated bytes. Reject any discrepancy and roll back all writes. Never run KoSIT, start a process, upload or send inside this transaction. Persist document, snapshot, final number, validation evidence, XML staging and publication outbox atomically. Use a single shared issuance contract before sales FINALIZED, workshop ISSUED, vehicle sale number assignment and credit FINALIZED. In particular, move the vehicle preflight ahead of `assignInvoiceNumber` even if an invoice row is created during the transaction.

**Contention.** On stale input release locks before repeating preflight. Allow one automatic retry only for a number-only collision, subject to the same fixed deadline per attempt. Changed business inputs require user review. Exhaustion returns 409. A validator timeout returns 503 without allocation. No silent retries after unknown commit outcome. Resolve by idempotency key before any new work. Qualify this budget before release.

**Measured (AUT-4295, 2026-12-25).** Local development container (4 vCPU), warm KoSIT process, one sales XRechnung per run, five runs of the e2e scenario `the pinned KoSIT rules accept the bytes`. The two values are measured separately and logged per structured issue as `E-invoice issued: attempt N, preflight X ms, commit transaction Y ms.`

| Phase | Locks | Measured |
|---|---|---|
| Preflight: read, serialize, one KoSIT run | none | 86–192 ms |
| Commit transaction: number, stock, snapshot, staging, outbox | held | 72–117 ms |

These are not Cloud Run values and say nothing about cold start, p95 or contention; G1 validation still has to measure them.

### Publication, evidence and delivery

Use separate state machines. Financial status never depends on a delivery callback.

- Publication moves from STAGED to VERIFYING to READY. A transient failure moves to RETRYABLE. A mismatch goes to QUARANTINED and requires an authorized review. Claim work with a lease and compare state/version on completion. Expired claims resume the existing publication. The state is stored on the `PUBLISH` outbox row (AUT-4299); `PENDING` there means STAGED, also while a ZUGFeRD hybrid is still missing.
- AUT-4298 builds the ZUGFeRD hybrid: while the `PUBLISH` row waits, the publication job asks the PDF worker (`POST /e-invoices/{id}/hybrid/worker`, a signed Cloud Task) for it. The worker renders the frozen snapshot with Typst (a structured credit note freezes the letterhead of its original; without a frozen letterhead the layout is neutral, never the live brand profile), packages the staged XML with the hash-pinned pikepdf/qpdf of `apps/core-api/pdf-packager`, runs the production checks and stages the bytes. A failed check, a snapshot or XML that no longer matches its committed digest, or a render failure that a retry cannot change sets the row to QUARANTINED with rule `HYBRID_*`. CI runs veraPDF and KoSIT on the result (EI09). G1 packaging on Cloud Run, G3 sign-off and the release SBOM are still open.
- Save the canonical bytes before dispatch. Upload XML with create-only generation precondition. ZUGFeRD additionally requires the full PDF/A-3b with embedded identical XML. Use native Typst PDF/A-3b with the approved modules, fonts and sRGB output intent. Before publishing, the JVM-free worker checks the sRGB OutputIntent, PDF/A identification (part 3, conformance B), Factur-X XMP including filename, type, version and level, catalog AF and name-tree identity, and `/AFRelationship /Alternative`. Re-extract the sole `factur-x.xml` and compare its SHA-256 to the committed canonical XML digest. Quarantine any mismatch. These checks do not certify full PDF/A conformance. XRechnung delivers standalone XML.
- Persist the intended hybrid bytes or an immutable staging reference and digest before upload. A fresh rendering can change metadata. Recover lost acknowledgements by reading the expected key and verifying generation, content digest and document binding. Never substitute a newly rendered object. No partial downloads, stale cached PDF fallback or archive overwrite.
- One dispatch record per document, recipient and idempotency key. Only READY can queue email. Recheck role, authorized site, recipient, consent, profile and delivery window on dispatch. Reuse an existing message key on retry. An ambiguous provider outcome enters review until reconciled. A new intentional resend is a separate audited action. No XML or bearer links in generic events or logs.

- AUT-4300 implements download and e-mail delivery. `GET /invoices|credit-notes/{id}/e-invoice` and `.../artifacts/{xml|hybrid}` read only verified archive generations of a `READY` publication, after tenant, persisted site and current site grants; the ordinary PDF route of a ZUGFeRD document returns the archived hybrid. `POST .../deliveries` (`Idempotency-Key`, recipient by customer reference) writes one outbox row, sent by the publication job. It is refused without the current release evidence and an `EInvoiceChannelApproval` of seller, profile and channel for that release, and both are checked again on dispatch. No route or screen creates approvals: they are recorded as activation evidence, so delivery stays locked until then. E-mail is the only channel, there is no batch output, and a send with an unknown outcome stays in `REVIEW`. No marketing consent applies to a transactional invoice mail.

### Inbound supplier invoices (AUT-4301)

Nothing here posts, pays or changes a vendor. The purchase bill made from a receipt is described in the next section.

- **Upload.** One to ten files per request, each PDF or XML by content and at most 10 MB, for one company of the caller's sites. Every file has its own result: `RECEIVED`, `DUPLICATE` or `REJECTED` with a code. A rejected file does not affect the others.
- **Archive first.** The original is published create-only under tenant, company and SHA-256, read back and verified, before the receipt row exists and before anything is parsed. The same bytes for the same company give the existing receipt; the repeated upload is written to the audit log.
- **Reading.** Every file is read in an isolated process with memory and time limits, two at a time. In a PDF the invoice XML is found by root element and namespace, not by file name (embedded files with the same name all count), and archived as its own object. XML is UTF-8, at most 5 MB, without any DOCTYPE or ENTITY.
- **Profiles.** ZUGFeRD EN 16931, XRechnung CII and XRechnung UBL, chosen by the exact guideline in the file.
- **Status.** `NO_E_INVOICE`: a PDF without invoice XML. `VALIDATION_PENDING`: the validator gave no trusted answer; `POST .../validate` repeats the check from the archived bytes, at most once a minute, unless the receipt is valid with its lines read or has an active bill. `NEEDS_REVIEW`: at least one finding of severity `error`. `VALID`: accepted, warnings allowed. An outage never decides the status.
- **Findings.** `XML_MALFORMED`, `XML_DECLARATION_FORBIDDEN`, `XML_ENCODING_UNSUPPORTED`, `XML_TOO_LARGE`, `PDF_UNREADABLE`, `AMBIGUOUS_PAYLOAD`, `UNSUPPORTED_PROFILE`, `INVOICE_NUMBER_MISSING`, `RULE_FAILED` with the rule ID, `RECIPIENT_MISMATCH` and `REFERENCE_CONFLICT` with the earlier receipt. For the purchase bill (AUT-4302): `CREDIT_NOTE`, `FOREIGN_CURRENCY`, `DOCUMENT_TYPE_UNSUPPORTED` (type code other than 380), `TAX_UNSUPPORTED`, `CONTENT_UNSUPPORTED` with the reason, and the warning `PREPAID_AMOUNT`.
- **Recipient.** VAT IDs decide when the file and the company both have one, otherwise the names. The chosen company never changes.
- **Reference.** Same company, same number (without spaces and case) and same supplier (VAT ID, tax number or name) with other bytes is a conflict of the later receipt. A lock on company and number makes this safe for parallel uploads.

### Purchase bills from supplier e-invoices (AUT-4302)

- **Vendor.** Found by VAT ID. Without a VAT ID in the file, posted bills with the same tax number give a suggestion only. Never by name; no vendor is created or changed. An IBAN in the file that is not the stored one is a warning, always masked.
- **Automatic draft.** After an upload, a repeated upload or a repeated check, only when the receipt is `VALID`, exactly one active vendor has the VAT ID, nothing needs a confirmation and no bill with this number exists. A failure never fails the upload; the receipt stays in the list "E-Rechnung prüfen".
- **Draft by a person.** The person chooses the vendor and confirms `RECIPIENT_MISMATCH`, `REFERENCE_CONFLICT`, `PREPAID_AMOUNT` or `SELLER_MISMATCH`. Other errors block. The audit log keeps what was confirmed.
- **Lines.** One bill line per line, charge and allowance of the file, with the quantity of the file in our unit. Cents left over by rounded unit prices go into one line per tax rate, so the net per tax rate equals the file.
- **Order lines.** Delivery note, then order number, then part number (vendor article number, SKU, EAN, then the successor chain). A reference never falls over to another order. Several hits, an unknown part or reference, or a quantity that cannot be used leave the line open; an open line blocks posting. Orders of other sites are never shown.
- **Attach.** A bill of the same vendor, number and company that was entered by hand gets the link only. A receipt from before AUT-4302 needs a repeated check first. There is no way to detach.
- **One bill.** A receipt has at most one active bill. Row locks keep this true for parallel requests, in the order bill, vendor numbers, receipt. A deleted, returned or cancelled bill frees the receipt.

## Database Impact

### New Tables / Columns

Proposed Prisma names use UUID strings for IDs, UTC DateTime for instants, database Date for calendar days, Decimal for quantities and money, and lower snake_case physical names. Required unless marked optional. Every new row has `tenant_id` and unique `(tenant_id,id)`. Use composite FKs for every owner and nested record. For operational records enforce matching persisted site and seller via composite owner references and transaction checks. No cascading deletes of financial evidence.

| Model / physical table | Data and constraints |
|---|---|
| LegalEntityEInvoicePolicy / legal_entity_e_invoice_policies | legal_entity_id, revision Int, classification enum OUT_OF_SCOPE / EXEMPT_TRANSITIONAL / MANDATORY_EN16931, scope_code, valid_from, valid_until?, prior_year?, turnover_band? (LE_800000 / GT_800000), evidence_ref, approved_by, approved_at. Unique tenant/seller/revision. Published revisions immutable. |
| LegalEntityEInvoiceProfile / legal_entity_e_invoice_profiles | legal_entity_id, profile_code, profile_version, rules_sha256, serializer_version, mapping_version, enabled Boolean default false, approval_ref?, version Int. Unique tenant/seller/code/version. One enabled version per code and seller by partial unique index. Entitlement is platform-controlled. |
| EInvoiceDocument / e_invoice_documents | site_id, legal_entity_id, invoice_id? XOR credit_note_id?, policy_id, profile_id, snapshot_sha256, xml_sha256, state, version, created_at, operation enum INVOICE or CREDIT_NOTE, request_key, request_sha256. Tenant-scoped unique indexes on each non-null parent and on operation plus request_key (operation is the parent kind). Reject mismatched replays. |
| EInvoiceStage / e_invoice_stages | document_id, kind XML or HYBRID, encrypted_bytes Bytes, sha256, created_at. Unique tenant/document/kind. Only the cleanup job can delete after verification. |
| EInvoiceArtifact / e_invoice_artifacts | document_id, kind, bucket, object_key, object_generation String, sha256, size_bytes BigInt, media_type, verified_at. Unique tenant/document/kind and bucket/key/generation. Immutable for both invoices and credits. This is the authoritative generation and SHA-256 for credit artifacts. |
| EInvoiceValidation / e_invoice_validations | document_id, kind, content_sha256, tool_version, bundle_version, bundle_sha256, outcome, rule_ids String[], report_sha256, protected_report_ref, checked_at. Append-only. Preflight evidence persists with successful commitment. Bind subsequent reports to the exact artifact digest. |
| EInvoiceDispatch / e_invoice_dispatches | document_id, operation PUBLISH or EMAIL, request_key, request_sha256, state, lease_until?, attempt Int, retry_at?, protected_recipient_ref?, provider_ref?, error_code?, created_at. Unique tenant/document/operation/request_key. Transactional outbox with indexed state/retry_at and scoped claims. |
| SupplierEInvoiceReceipt / supplier_e_invoice_receipts (AUT-4301) | legal_entity_id, source, status, filename, media_type, size_bytes, sha256, bucket, key and generation of the original and of the embedded XML, syntax, profile, facts of the file, findings Json, conflicting_receipt_id?, uploaded_by_user_id. AUT-4302: content Json? (lines, tax groups, references, bank accounts), last_check_at?. Unique tenant/company/sha256. |
| SupplierEInvoiceValidation / supplier_e_invoice_validations (AUT-4301) | receipt_id, content_sha256, profile, tool and bundle versions, bundle_sha256, outcome, rule_ids, report_sha256, checked_at. Append-only, one row per finished validator run. |

### Modified Tables

- AUT-4302: PurchaseInvoice gets `supplier_e_invoice_receipt_id` (restricting reference) and `total_difference_reason`; PurchaseInvoiceLine gets `e_invoice_line_no` and `assignment_open`.
- LegalEntity retains its existing seller fields. Add optional `e_invoice_policy_id`, `seller_contact_name`, `electronic_address`, `electronic_address_scheme` and `payment_means_code`. Require a valid tenant/seller bank account for transfers. Enabling a profile requires a policy belonging to the same seller.
- Customer retains PRIVATE/COMPANY. Add nullable billing-only `customer_type` (B2C, B2B, B2G), `e_invoice_profile`, `electronic_address`, `electronic_address_scheme` and `buyer_reference`. Store the endpoint and scheme as a pair. Mandated profile and ordinary preference are distinct via `profile_required` default false.
- Invoice and the respective source draft store optional overrides `buyer_reference`, `purchase_order_reference`, `e_invoice_profile`, endpoint and scheme. Add `unit_code`, `aw_minutes` Decimal(12,6) and `unit_mapping_revision` to source lines where missing. Credits derive applicable facts from the original, with explicit correction identity. No retrospective defaults for historic records.
- Add an optional versioned `e_invoice` section to new Invoice and CreditNote snapshots. Freeze effective facts, line-source map, policy decision, serializer, mapping and rule versions. Keep the final XML digest outside the serializer input to avoid circular hashes. Existing invoice archive fields retain their legacy purpose. Never use mutable credit PDF storage pointers as proof of publication.
- AUT-4296: a credit note repeats the frozen `e_invoice` facts of its original. An original issued as a PDF has none, so the current facts of that invoice apply. The 381 XML carries a due date (the credit date) and no payment terms text; a flat price reduction is one C62 unit. "Storno der Gutschrift" of a structured credit note is refused (`CREDIT_NOTE_REVERSAL_E_INVOICE_UNSUPPORTED`) until a structured counter document exists. A credit note on a structured collective counter invoice also freezes the delivery notes of the credited lines and their share of a flat line discount (AUT-4542). Known difference: a partial credit of a line with a flat discount on any other structured invoice still prints the full discount in the PDF.

Ship additive migrations and readers before writers. Validate tenant-safe parent keys and existing constraints before adding FKs. Roll back by disabling new structured writes only for independently eligible cases. Keep archive readers, recovery workers and mandatory issuance blocks operational.

### Deletion Policy Impact

Apply the [retention matrix](../../../deletion-policy.md). A staging copy is eligible for removal only after verified archival of the complete required set and durable generation and digest evidence. Failure, age, cancellation and legal holds never silently discard the sole remaining bytes. Separate staging cleanup permission from archive access.

## API Contract Changes

All routes below are internal under `/api`. Regenerate backend OpenAPI and web types together during implementation. Preserve existing permission checks for each command. A service principal needs explicit site and operation grants. No new public, MCP or webhook scope.

### New Endpoints

| Method and route | Contract |
|---|---|
| GET /legal-entities/{id}/e-invoicing | Authorized finance administrators receive active policy, profile revisions and readiness findings. Never expose private evidence bytes. |
| PATCH /legal-entities/{id}/e-invoicing | OWNER/ADMIN within finance permissions submit expectedVersion, policy, configured profiles and seller defaults. Return readiness and revision. Reject incomplete activation with 422, stale revision with 409. No client entitlement writes. |
| GET /invoices/{id}/e-invoice and /credit-notes/{id}/e-invoice | Existing document readers with download permission receive profile, state, safe rule IDs, verified kinds and timestamps. No GCS path or staging bytes. |
| GET /invoices/{id}/e-invoice/artifacts/{kind} and the credit-notes equivalent | Authorize each read. Stream verified generation as application/xml or application/pdf with a safe filename and private no-store headers. Missing or out-of-scope document returns 404. Incomplete publication returns 409. |
| POST /invoices/{id}/e-invoice/deliveries and the credit-notes equivalent | Require document access, explicit send permission and Idempotency-Key. Accept only an authorized recipient reference and EMAIL channel. Return 202 with delivery ID and status. Replays return the original result. Reject changed payload for the same key. |
| POST /supplier-e-invoices | AUT-4301, `purchase.invoice.create`. Multipart `legalEntityId` and `files` (1 to 10). Returns one result per file in upload order. A company outside the caller's sites returns 404. |
| GET /supplier-e-invoices | AUT-4302, `purchase.invoice.read`. Cursor list, newest first: receipts of the caller's companies that hold an e-invoice and have no active bill. |
| GET /supplier-e-invoices/{id} | `purchase.invoice.read`. Status, provenance, facts, findings and validations. AUT-4302: active bill, vendor suggestion, bank and seller warnings, existing bill and needed confirmations, with `?vendorId` for another vendor. No storage location. Out of scope returns 404, also on the routes below. |
| GET /supplier-e-invoices/{id}/comparison | AUT-4302, `purchase.invoice.read`. Each file line against the order of the active bill; 404 without one. |
| POST /supplier-e-invoices/{id}/draft | AUT-4302, `purchase.invoice.create`. `vendorId` and `confirm`. Returns 201 with the bill ID; 409 when the file is used, cannot be drafted, needs a confirmation or a bill exists. |
| POST /supplier-e-invoices/{id}/attach | AUT-4302, `purchase.invoice.update`. `purchaseInvoiceId`, `vendorId` and `confirm`. Writes only the link. |
| POST /supplier-e-invoices/{id}/validate | `purchase.invoice.create`. Repeats a check from the archived bytes, at most once a minute; 409 when it is not needed or a bill is linked. |
| GET /supplier-e-invoices/{id}/original and /xml | `purchase.invoice.read`. Verified bytes as attachment, nosniff and private no-store. |

### Modified Endpoints

| Existing operation | Change |
|---|---|
| POST /customers, GET/PATCH /customers/{id} | Optional typed billing details, reference defaults and scheme validation. Keep generic list projections unchanged. |
| PATCH /sales/invoices/{id} and applicable source draft writes | Persist typed recipient overrides and validate pairs. Do not overload notes or custom fields. |
| PUT /sales/invoices/{id}/finalize, PATCH /invoices/{id}/issue, POST /vehicle-sales/{id}/finalize, POST /credit-notes/{id}/finalize | Run the same preflight on the server. Preserve the existing command and credit idempotency contracts. Require a stable request key for structured issuance. Return existing response plus optional structured status. No client XML, total, seller identity, validation result or final number accepted. |
| Existing invoice and credit PDF routes | Preserve ordinary historic access. For newly structured documents the legal download resolves the verified artifact. A human-readable XRechnung preview must be identified as a representation and cannot satisfy delivery. |

Errors carry `code`, `fieldPath`, `ruleId` when available, `retryable` and correlation ID, never raw XML. Preserve 401/403 and scoped 404. Use 422 for business or profile failure, 409 for stale state or unavailable artifacts and 503 for validator unavailability. UI translates codes rather than rendering validator text.

## UX Compliance

Keep policy, entitlement status, seller contact, profile checks and test evidence in the existing settings tabs. Separate saving a draft from explicit activation. A billed-customer edit previews effective defaults without overwriting explicit references. Highlight failures beside fields and summarize unresolved rule IDs near issue. Show the issued number independently of packaging and email state. Prevent duplicate submission while preflight runs. A publication failure offers retry of the original publication, never another issue command.

Use German and English strings, shared status badges, top-right page actions, 750 ms autosave for complex drafts and InlineEdit on blur for isolated edits. Registry actions and Cmd+K share role checks, disabled reasons and confirmations. Issuance, activation and sending are server-confirmed mutations with stable keys and inventory entries. Use scoped query factories and realtime invalidations. Keep pending states, keyboard handling and transitions compliant with ADR-0036.

## Component Design

| Proposed surface | Responsibility |
|---|---|
| Finance settings / EInvoiceProfilePanel | Review policy revisions and eligibility evidence. Validate activation without producing a number. |
| Customer and document / EInvoiceRecipientFields | Capture billing class, endpoint, scheme and references. Show inherited and overridden values. |
| Invoice and credit / EInvoiceDeliveryPanel | Show STAGED, VERIFYING, READY, RETRYABLE or QUARANTINED independently of legal status. Show delivery outcome, authorized downloads and recovery actions. |
| API / EInvoiceProfileRegistry and preflight service | Versioned serializer and ruleset selection, identity-bound validation and locked equivalence checks. |
| Worker / packaging and publication ports | Produce a conformant hybrid where needed, verify both artifacts and publish through the outbox. |

## Testing Plan

- Red first for each EI case. Run real PostgreSQL concurrency tests across all four command paths. Cover fixed prefixes, primary and secondary sellers, missing counters, calendar rollover, source changes, lost responses and simultaneous retries.
- Freeze DE and EN visual fixtures with multiple pages and transparent logos. Compare typed public facts, extraction digest, line traceability, VAT and payment terms. Include negative sentinel, incompatible profile, partial credit, missing reference and cross-site fixtures.
- Require pinned KoSIT and FeRD rules, veraPDF 3b, XMP and file association checks and negative controls. Check XRechnung-specific rules separately. Run storage recovery and replay tests with generation preconditions. No skipped required gate counts as approval.
- Test permission parity, conflict handling and localized errors with the real generated API client. Require OpenAPI drift, frontend interaction, lint, build and CI gates.
- Assert unauthorized identities and mismatched bundle versions fail before numbering. Test timeout, unavailable warm capacity and a stale candidate. Verify no validator traffic inside the commit transaction.
- EI09 runs veraPDF on the packaged fixtures in CI. Require passing veraPDF PDF/A-3b reports for every supported renderer, font, branding and packaging release before deployment. Archive reports keyed by build and fixture hash. Validate deliberately broken output intents and attachments as negative controls. Production checks are the deterministic checks above.

### Mandatory production activation gates

**All three gates must pass before Slice 1 production activation.** Record evidence against the exact release and seller approval. Failure, missing evidence or a changed image or bundle invalidates the affected approval. Existing mandatory issuance blocks stay in force.

| Gate | Required evidence | Slice 1 ownership |
|---|---|---|
| G1 · Linux Cloud Run | Run the actual shipping images with the sizing above. Record cold start to readiness, warm p50/p95/max, queue wait, cgroup peak including children, timeouts and restarts. Require no OOM or unexpected restart and verified memory headroom at the selected concurrency. Pass all three parts below. | See the parts below. |
| G2 · Complete FeRD bundle | Pin the full ZUGFeRD 2.6 / Factur-X 1.10 EN 16931 XSD, Schematron and code lists by version and checksums. Run positive 380 and 381 fixtures and negative controls for unit, totals, profile and XMP. Bind the actual rule evidence and require the separate veraPDF release suite. Neither the 1.09 XSD nor generic EN 16931 CII acceptance closes this gate. | AUT-4290 owns the bundle. AUT-4293, AUT-4296 and AUT-4298 supply fixtures. |
| G3 · Human acceptance | Record named, dated design and tax-adviser approval of the release fixtures per seller. Check branding, legibility, pagination, legal text, totals, BG-3, margin PDF exclusion from XML and recipient eligibility. Reapprove affected releases. | AUT-4291 owns visual parity. AUT-4298 collects final hybrid sign-off. |

G1 has three parts. Each closes with its own issue, so AUT-4291 does not wait for packaging that AUT-4298 adds later.

| G1 part | Required evidence | Closes |
|---|---|---|
| Rendering | Browser-free worker without packaging: a cold replacement, the 100-line invoice and credit PDFs and the largest approved fixture at concurrency 1 and at least 2. `core-api`: synchronous renders and previews under normal API load. On both services verify the sandbox, the font inventory and the SBOM. | AUT-4320, then AUT-4291 |
| Packaging | The worker image with pikepdf/qpdf: repeat the worker runs with the 100-line hybrid pair. Require compiler exit before packing and review the extended SBOM. | AUT-4298 |
| Validation | Warm validator p95 within the 3,000 ms budget, lock duration under collisions, controlled timeout without number loss and the deployed IAM boundary. | AUT-4290 and AUT-4295 |

AUT-4292 must reject activation until all three gates have passed, including every part of G1. AUT-4300 verifies the same release evidence before enabling delivery. These are acceptance criteria for existing issues, independent of their scheduling dependencies.

## Open Questions

1. Record the approved Linux image and 2.6 bundle checksums, font licenses and dependency inventory for G1 and G2. The selected packaging path is pikepdf/qpdf.
2. Verify the fixed timeout and bounded retry under load. Measure how often concurrent submissions invalidate a preview before deciding whether to serialize preflight by series outside the database.
3. Obtain seller-specific tax, recipient channel, retention and operational approvals. No profile is enabled simply by merging this document.

## References

[ADR-0054](../../01-ADR/2026-12-22-structured-e-invoicing.md) governs scope. [ADR-0051](../../01-ADR/2026-12-14-invoice-series-per-legal-entity.md) governs RE numbering. [ADR-0023](../../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md) governs original documents and credits. The [spike](structured-e-invoicing-spike.md) reports measurements and limitations.

## Linear Tracking

[AUT-4288](https://linear.app/auto-core-platform/issue/AUT-4288) owns the delivery plan. [AUT-306](https://linear.app/auto-core-platform/issue/AUT-306) remains the historical Austria-oriented reference. No duplicate implementation tickets are required.

| Slice | Issue | Blocked by | Mandatory activation evidence |
|---|---|---|---|
| 1.1 | [AUT-4289](https://linear.app/auto-core-platform/issue/AUT-4289) Pflicht, Übergangsregel und Empfängervorgaben je Gesellschaft prüfen | — | — |
| 1.2 | [AUT-4290](https://linear.app/auto-core-platform/issue/AUT-4290) Profilregister, CII-Verträge und KoSIT-Prüfpakete einrichten | — | G1 validation + G2 |
| 1.3 | [AUT-4291](https://linear.app/auto-core-platform/issue/AUT-4291) Typst-Cutover koordinieren und abnehmen | Close after AUT-4318 → AUT-4319 → AUT-4320 | G1 rendering + G3 layout |
| 1.4 | [AUT-4292](https://linear.app/auto-core-platform/issue/AUT-4292) Verkäufer-, Käufer- und Zahlungsdaten in Einstellungen und Belegen erfassen | AUT-4289, AUT-4290 | Enforce G1 + G2 + G3 |
| 1.5 | [AUT-4293](https://linear.app/auto-core-platform/issue/AUT-4293) STANDARD-Rechnungen aus eingefrorenen Fakten in CII übersetzen | AUT-4292 | G2 |
| 1.6 | [AUT-4295](https://linear.app/auto-core-platform/issue/AUT-4295) Vorprüfung und atomare Nummernvergabe für alle Ausstellungswege absichern | AUT-4293 | G1 validation |
| 1.7 | [AUT-4296](https://linear.app/auto-core-platform/issue/AUT-4296) Rechnungskorrekturen als CII-Gutschrift 381 ausgeben | AUT-4295 | G2 |
| 1.8 | [AUT-4297](https://linear.app/auto-core-platform/issue/AUT-4297) Sammelrechnungen auf unveränderliche v3-Quellen abbilden | AUT-4295, AUT-652 | — |
| 1.9 | [AUT-4298](https://linear.app/auto-core-platform/issue/AUT-4298) Phase D · Factur-X-Hybride im Typst-Worker erstellen und prüfen | AUT-4320, AUT-4291, AUT-4296 | G1 packaging + G2 + G3 |
| 1.10 | [AUT-4299](https://linear.app/auto-core-platform/issue/AUT-4299) XML, Hybrid und Nachweise ohne Überschreiben archivieren | AUT-4295 | — |
| 1.11 | [AUT-4300](https://linear.app/auto-core-platform/issue/AUT-4300) Geprüfte E-Rechnungen herunterladen und per Outbox zustellen | AUT-4298, AUT-4299 | Enforce G1 + G2 + G3 |

AUT-4299 does not depend on AUT-4298. Publication treats the hybrid as bytes with a committed SHA-256, so EI14 and EI15 use a synthetic hybrid: a fixed PDF with the matching `factur-x.xml` attached. AUT-4298 owns the PDF/A, XMP and AF checks. AUT-4300 depends on both and repeats EI14 with a real AUT-4298 hybrid before it enables delivery.
