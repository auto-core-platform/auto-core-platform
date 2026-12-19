---
title: "ADR-0049: Electronic Signatures via autosign for Estimates and Privacy Declarations"
date: "2026-12-18"
status: proposed
deciders: "Product Owner, Engineering Team"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - integration
  - workshop
  - estimate
  - dsgvo
  - privacy
  - multi-tenancy
  - audit
---

# ADR-0049: Electronic Signatures via autosign for Estimates and Privacy Declarations

## Status

**Proposed — 2026-12-18.** Target design for a provider-neutral signature layer with autosign (AUTOSCAN GmbH) as the first provider. It covers two flows: signing a workshop Kostenvoranschlag (KVA, `WorkshopEstimateVersion`) and signing the customer's privacy declaration (Datenschutzhinweis plus optional consents). This ADR changes no product code, Prisma schema or configuration. Section 13 cuts the work into four vertical slices. Development of slice 1 can start against AUTOSCAN's demo installation `https://demo.autosign.app` once AUTOSCAN issues an API user for it. **Go-live at a dealer is blocked** until the connectivity question O1 (section 12) is answered for that dealer's installation.

Every statement about autosign is either a fact from `docs.autosign.app` or from the OpenAPI document of the demo installation (both read on 2026-12-18; see "autosign integration profile"), or it is marked **Assumption** or **Open question**. Nothing about autosign beyond those sources is assumed silently.

**Builds on (does not amend):**

- [ADR-0025](2026-10-02-customer-communication-and-approvals.md): estimate lifecycle, snapshot at send, approval evidence, outbox. An autosign signature becomes one more **approval channel** of a `SENT` version; all ADR-0025 approval rules (409 when not `SENT`, `valid_until`) apply unchanged.
- [Customer consent and contact preferences](../02-Feature-Specs/Platform/customer-consent-and-contact-preferences.md) (Epic 7, accepted spec): append-only `CustomerConsent` ledger, controller scoping, `CustomerPrivacyNoticeReceipt`. This ADR is the first implementer of `CustomerPrivacyNoticeReceipt`.
- [ADR-0007](2026-04-12-async-pdf-pipeline.md) (PDF pipeline and immutable archive), [ADR-0011](2026-04-12-atomic-status-transition-guards.md) (guarded transitions), [ADR-0013](2026-04-15-row-level-multi-tenancy.md) (tenant isolation), [ADR-0015](2026-05-26-audit-tracing-and-operational-logging.md) and [ADR-0048 (audit hash chain)](2026-12-14-audit-log-append-only-hash-chain.md), [ADR-0036](2026-11-02-frontend-interaction-rules.md) (action registry), [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md) (envelope-encrypted secrets, domain-event fan-out), [ADR-0045](2026-12-13-pure-date-values.md) (pure dates).

**Not related to** [ADR-0044](2026-12-05-autoscan-scanner-integration.md) beyond the vendor: the scanner calls ACP over SOAP; here ACP calls autosign over REST. No shared credentials, principal or module.

## Context

### Business goals

1. **KVA signature.** An advisor sends a KVA of a workshop order to autosign: either to a tablet at the counter or as a remote signing link. The order page shows the signature state with timestamps and actions, and the signed PDF is downloadable from ACP. Revisions, expiry, resend and several versions per order must be safe.
2. **Privacy declaration (DSGVO).** A customer signs the workshop's privacy declaration through autosign: from the customer record, or during intake / KVA at the counter. The signed result flows back automatically: a privacy-notice receipt, one structured consent event per optional purpose and channel the customer chose, and the signed document as proof. New declaration versions and later revocation keep a complete history.

### Legal drivers (engineering reading, not legal advice)

- **Art 7(1) DSGVO:** the controller must be able to *demonstrate* consent. Proof must stay under the controller's (the workshop's) control for as long as the consent is relied on, plus the proof period already modelled in `customer-consent-retention.helpers.ts`.
- **Art 13 DSGVO:** information is *given*, not consented to. The Datenschutzhinweis is a receipt, never a consent and never a precondition for service (accepted consent spec).
- **Art 7(2)–(4):** optional consents must be separate, granular, not pre-ticked, and revocable as easily as given. Refusing them must not block the order.
- **Estimate evidence and retention:** ADR-0025 §2 and §10 (3 years, extended to 7 years when the order is invoiced). A signed KVA is approval evidence of the same version and follows the same retention.
- An autosign signature is not claimed to be a qualified electronic signature (O9). UI wording is "elektronisch unterschrieben (autosign)", in line with ADR-0025's ban on "digital signiert" for link approvals.

### What already exists in ACP (verified in code on 2026-12-18)

| Area | Existing building block | Consequence for this ADR |
| --- | --- | --- |
| Estimate | `WorkshopEstimate` (one per order, `@@unique([tenant_id, workshop_order_id])`), `WorkshopEstimateVersion` (`DRAFT → SENT → APPROVED / DECLINED / EXPIRED / SUPERSEDED`, snapshot, `snapshot_sha256`, archived PDF with `pdf_sha256`, `retain_until`, `legal_hold`), `WorkshopEstimateApproval` (append-only, one per version, `channel`), `EstimateApprovalChannel`, `EstimateSendChannel` | A signature is a new approval channel and a new send channel. Supersession on send (`workshop-estimate-send.transaction.ts`) is the hook for cancelling open signature requests. |
| Estimate events | `workshop_estimate.decided.v1` in `domain-event.constants.ts`, consumer `workshop-estimate-decided-consumer.*` | Reused unchanged: a signature that approves a version emits the existing event. |
| PDF archive | `PdfStorage.publishImmutableObject` (create-only, `ifGenerationMatch: 0`, SHA-256, generation), read links ≤ 15 min (`common/pdf/pdf-storage.ts`) | Signed PDFs and evidence snapshots are stored with the same primitive. |
| Consent | `CustomerConsent` (append-only, per controller `LegalEntity`, channel, purpose, `sequence`, `text_version`, `text_snapshot`, `evidence`, `idempotency_key`, `retain_until`), `CustomerConsentPurpose`, `CustomerConsentSource`, `CustomerCommunicationState` revision fence, `recordCommunicationEvent`, retention helpers | Signed consents are written through the same service path, with a new source value. |
| Privacy notice | `CustomerPrivacyNoticeReceipt` is specified in the consent spec but **not implemented** | Implemented here (slice 3). |
| Secrets | `webhook-secret-envelope.ts`: AES-256-GCM envelope with per-secret DEK, KEK from `SECRET_ENCRYPTION_KEY`, AAD bound to tenant and row | Extracted to a shared helper and reused for the autosign API key. |
| Jobs | Cloud Scheduler HTTP cron (`core-api-cron-job-names.ts`, `runForEachTenant`, advisory locks), Cloud Tasks workers with signed payloads (PDF, outbox, domain-event consumers) | Polling and outbound dispatch use these; no new infrastructure type. |
| Outbox | `NotificationOutbox` with contact guard, retry, replay, body purge | Remote signing links are emailed through it. |
| Audit | `AuditService.recordTenantMutation`, hash-chained `audit_logs` | Every state change and every staff action is audited. |
| UI | `WorkshopEstimateCard`, `EstimateStateBadge`, `CustomerConsentPanel` (customer tab "consent"), Settings tabs `webhooks` and `scanner` | Extended, no parallel screens. |
| autosign | No code, ADR, spec or Linear issue mentions autosign. | Greenfield integration. |

## autosign integration profile (facts from `docs.autosign.app`)

**Sources read on 2026-12-18:** the sitemap (64 URLs) and every page in it: landing page, `api/*` (9 operations plus the API overview), `configuration/*` (application settings, authentication, external signing, installation settings, template tokens), `guides/*` (contact from template, data privacy, deep links, documents by system, feature setup, installation checklist, PDF form fields, update service) and the `reference/*` class pages. The API pages render their request and response schemas client-side; the schemas were read from the OpenAPI operation objects embedded in the site bundle (`info.title = "autosign API"`, `version = v1`). There is no `llms.txt` and no downloadable `openapi.json` (both 404). Nothing was unreachable.

**Demo installation `https://demo.autosign.app`, read on 2026-12-18 without credentials:** `GET /swagger/v1/swagger.json` serves the full OpenAPI 3.0.1 document (`autosign API`, `v1`): the same 9 operations and 26 component schemas as the docs, with every body schema `additionalProperties: false` and the complete `ApplicationErrorCode` list (P3). `GET /api/clients` and `GET /api/signature-folder-infos` answer **401** with `WWW-Authenticate: Basic realm="autosign API", Bearer realm="autosign API"`. `/internal` and `/signature-folder-status/*` redirect to the OTP login. No authenticated call was made (ACP has no API user for the demo yet).

### P1 Product and tenancy

- autosign is an **installed Windows service** (component `App`, default port 1090, SQL Server for production, SQLite for tests), rolled out by the autosign Update Service from a per-customer `settings-installations.json` in AUTOSCAN's partner portal. Requirements: Windows Server 2012+, outbound SSL / WebSockets to `cloud.autosign.app` and `artifacts.autosign.app`.
- **"autosign is not a multi-tenant application."** Each company, tenant or system needs its own installation, configuration and database (installation checklist, feature setup "Multiple companies / Multiple tenants").
- **External reachability:** `ExternalBaseUrl` (e.g. `https://customer-name.autosign.app`, root path only) is used for external signing links. Either the AUTOSCAN-operated **Public Endpoint** (`PublicEndpoint.Secret`, tunnel via `https://cloud.autosign.app/tunnel`) or the customer's own reverse proxy. For the reverse-proxy variant the checklist says to **block external access to `/registered-device`, `/api`, `/swagger`, `/internal` and `/signature-folder-status`**. The demo installation shows that an AUTOSCAN-operated installation can expose `/api` over HTTPS to the internet behind Basic/Bearer authentication. (→ O1: whether dealer installations, in particular through the Public Endpoint, may do the same for ACP.)
- Existing connectors are DMS-side components (incadea DMS N721 / S4 / ARI, incadea CARLO, BC14). ACP would be a new "backend system" calling the REST API directly.
- No sandbox is documented in the guides, but AUTOSCAN runs the demo installation `https://demo.autosign.app` with the same API (see sources). Anonymous access exists for isolated dev/test installations only.

### P2 Authentication

- API v1 accepts **Basic** (`Authorization: Basic base64(userId:apiKey)`) or **Bearer** (`Authorization: Bearer {apiKey}`; an opaque API key, not OAuth/JWT). AUTOSCAN's own integrations use Basic.
- API users live in the customer's cloud `settings-api-users.json` (`Users[].UserId`, `Users[].ApiKey`); the cloud transmits only a SHA-256 digest of the key to the installation. Each calling system gets its **own** `UserId` and key. `AllowUnauthenticated` defaults to `false`.
- HTTPS is the responsibility of hosting/network, not of autosign.
- Internal browser pages use email OTP (separate from API auth; irrelevant for ACP).

### P3 Endpoints used by ACP

| Operation | Method and path | Use in ACP |
| --- | --- | --- |
| Create or update a signature folder | `PUT /api/signature-folders/{id}` | Create the folder for a remote link (the caller chooses `{id}`). Response: `id`, `versionId`, `signingUrlPath`, `signingExternalUrl` (only when `ExternalBaseUrl` is set), `registeredClientSigningUrlPath`. |
| Push a signature folder to a client | `PUT /api/clients/{clientId}/signature-folders/{id}` | Create the folder and open it immediately on a registered tablet or tablet group (`clientId` is a UUID). Response: `200` **without a body** (no `versionId`, no signing URL); ACP reads the version with `GET /api/signature-folder-info/{id}` afterwards (section 3.2). |
| List clients | `GET /api/clients` | Tablet picker and connection test: `id` (uuid), `name`, `active`, `type` (`Client` = one tablet, `Group` = registered members). |
| Send a signing link by email | `POST /api/signature-folders/{id}/email-pushes` | **Not used in v1** (section 3.4); body `{ recipients: string[] }`, one email to all recipients. |
| Get signature folder info | `GET /api/signature-folder-info/{id}` | Single refresh and reconciliation. |
| List signature folder infos | `GET /api/signature-folder-infos?acknowledgement-pending=true` | Polling loop. "Get all signature folder infos", optionally filtered by pending acknowledgements; no pagination parameter is documented. |
| Acknowledge | `POST /api/signature-folders/{id}/acknowledgements` | Report the processing result: `{ status, message? }`. |
| Download signed document | `GET /api/signature-folders/{id}/version/{versionId}/signed-document` (and `…/{id}/signed-document` for the current version) | Download the signed PDF of exactly the version ACP created. Available once at least one party has signed. The response content type is **not documented** (Assumption: PDF bytes). |

**Folder payload** (`PUT`, JSON; XML also accepted): `referenceId`*, `name`*, `date` (`yyyy-MM-dd`, display only), `initiator`* `{ name*, address }`, `signatoryParties[] { id, name, email, role, signee { name, email } }` (at least one; v4.0.0+), `documents[]`* `{ id*, name*, fileData (base64 PDF) | fileTemplateId, formFields[] { key*, value, readonly }, documentType { value*, displayValue } }`, `signingLocation`, `attributes[] { key, displayKey, value, displayValue }` (v4.1.0+). Fields marked * are required.

**Folder info** (GET): `id`, `referenceId`, `name`, `status`, `version { id, number, time }`, `versions[]`, `signingDetails[]` (one per signed party: `signatoryPartyId`, `clientInfo { id, name }`, `clientTime`, `clientTimeZoneId`, `signee`, `signatoryParty`, `signingLocation`, `email`, `emailConfirmation`), `signedDocument.formFields[] { key, value }` (v2.2.0+, **all** form fields of the signed document), `clientPushes[]`, `emailPushes[]`, `emailConfirmations[]`, `acknowledgement { status, message }` (latest, for the calling API user), `attributes[]`, `actionType`.

**Strict bodies:** every request and response schema in the demo OpenAPI document has `additionalProperties: false`. The adapter sends only the documented fields. **Assumption:** unknown fields are rejected with 400.

**Errors:** the operations declare HTTP 400 / 404 / 500 (`GET /api/clients`: 500 only). The OpenAPI document attaches the body `ErrorDetails { code, type, message }` to the **500** responses only; 400 and 404 have no declared body. **Assumption:** 400 and 404 carry the same `ErrorDetails`; the adapter still handles a missing or unparsable body (section 4). `code` is an HTTP status or an `ApplicationErrorCode`. The full list (demo OpenAPI document; the docs say only "starting at 1000"):

| Code | Name | Code | Name |
| --- | --- | --- | --- |
| 1000 | MissingParameter | 3000 | SignatureFolderAlreadySigned |
| 1001 | InvalidDocument | 3001 | MissingTemplateFileId |
| 1002 | TooManyPdfForms | 3002 | UnknownTemplateFileId |
| 1003 | NonReadonlyFormFieldsNotAllowed | 3003 | TemplateFileNotFound |
| 1004 | InvalidId | 3004 | InvalidStateForAcknowledgement |
| 1005 | DocumentsTotalSizeExceeded | 3005 | ExternalBaseUrlMissing |
| 1006 | TooManyDocuments | 3006 | SendEmailFailed |
| 2000 | ClientNotRegistered | 3007 | InvalidEmailAddresses |
| | | 3008 | EmailConfigurationMissing |
| | | 3009 | ConcurrentModification |

The schema gives names only, no conditions. `3000 SignatureFolderAlreadySigned` suggests that some operations are refused on a signed folder, but the data-privacy guide says that a DSE re-sent from incadea for the same contact "becomes a new version of this signature folder", i.e. a `PUT` on an already signed folder; which operations return `3000` is therefore open (O3), and this ADR does not rely on it. Inferences used in this ADR: acknowledging a folder that is not (partially) signed or expired is refused (`3004`); the folder id has a format rule (`1004`, rule not documented, O19); some uploads with editable form fields are refused (`1003`, condition not documented, O10).

### P4 Status model

| `SignatureFolderStatus` | Meaning (docs) |
| --- | --- |
| `0` Pending | Not signed at all and not expired |
| `1` Signed | Signed by all signatory parties |
| `2` Expired | Expired |
| `3` PartiallySigned | Signed by at least one party; can still be signed by others and/or expire |

| Acknowledgement status | Meaning (docs) |
| --- | --- |
| `0` Success | Processed |
| `1` RecoverableError | Retry; the folder stays acknowledgement-pending |
| `2` Error | Terminal error |
| `3` Ignored | Not relevant for this system (the doc sentence ends "Has the same effect as" and is truncated) |

Acknowledgement is allowed for (partially) signed or expired folders, is **scoped to the authenticated API user**, and is reset when the folder changes significantly (e.g. a further party signs). The docs present it as the mechanism for "external systems to perform stateless processing of signature folders and to report back the processing result".

There is **no** documented decline/reject status, **no** cancel/void/delete endpoint, **no** reminder endpoint other than repeating an email push, and **no** per-folder expiry field.

### P5 Lifecycle settings (per installation, not per folder)

- `Expiration.SignatureFolderExpirationMinutes`: default **720 (12 h)**, `0` disables expiry; `SignatureFolderExpirationForClientsMinutes` (optional) for folders pushed to tablets; `RunDelaySeconds` 30.
- `SignatureFolderLimits`: `MaxDocuments` 1000, `MaxTotalDocumentMegabytes` **10** (v4.19.0+).
- `EmailConfirmationMode`: `UserSelection` (default) / `AlwaysSend` / `NeverSend`: autosign itself emails the signer a confirmation with the signed document.
- `ArchiveDirectoryPath`: optional local archive, file name `[referenceID]~[name]~[ID]~[version]~autosign.pdf`. Without it, nothing is archived. No retention or TTL of folders in the autosign database is documented.

### P6 Sync

- **No webhooks or callbacks are documented** (the only "webhook" string in the site bundle is the generic OpenAPI renderer). Synchronisation is **polling plus acknowledgement**. The incadea connector picks up signed folders "in its regular autosign job, every 5 minutes by default".
- No rate limits and no idempotency keys are documented. `PUT` on a caller-chosen `id` is "create or update"; an update creates a new folder version (`versions[]`). Whether an identical repeated `PUT` creates a new version is undocumented (O3).

### P7 Form fields and templates

- autosign can **prefill** PDF AcroForm fields (`formFields`, values as strings, booleans as `"true"`/`"false"`, optional `readonly`) and **returns all field values** of the signed document in `signedDocument.formFields`. Required text fields are validated before signing; hidden-but-printable fields carry data invisibly.
- Common read-only fields (`SignatureFolder~Name`, `Signee~Name`, `Document~Type`, …) are filled by autosign. Field-name attributes `#O_SigneeEmail`, `#O_SigneeFirstName`, `#O_SigneeLastName` (v4.26.0+) take signee data from the form.
- **Templates:** PDFs in the customer's autosign *cloud configuration* can be referenced by `fileTemplateId`; `ui-` templates appear in "Create from template". The plain field `ActionType` (returned as `actionType`) tells the DMS what to do with the signed form; `NextForm`, if present, makes the tablet offer "Fill out again" after signing. Neither chains different documents.
- **A PDF form cannot be combined with other documents in the same signature folder** (documents by system, contact from template).
- The data-privacy guide documents an **incadea-specific** naming scheme (`Privacy~CL_[ConsentLevel]~F_22` etc., country-specific consent levels) and the template names `DATAPRIVACY.pdf` / `DATAPRIVACY_COMPANY.pdf`. A DSE re-sent from incadea "becomes a new version of this signature folder".
- **Not documented:** signature field placement or coordinates, the format of the signed PDF (visible signature page? cryptographic seal or PAdES?), a separate audit trail or certificate download, SMS delivery, embedded/iframe signing.

### P8 Delivery channels

| Channel | Supported by autosign | Mechanism |
| --- | --- | --- |
| Tablet on site | Yes | Push to a registered client or group (`PUT /api/clients/{clientId}/signature-folders/{id}`); tablets register by opening the installation in a browser (home-screen app). `ClientRegistrationExpiryInHours` keeps temporarily offline tablets pushable only if it is set above `0`; with the default `0` a tablet is unregistered as soon as it is inactive. |
| Remote signing link | Yes, if `ExternalBaseUrl` is set | `signingExternalUrl` from the `PUT` response |
| Email from autosign | Yes, if SMTP is configured | `email-pushes` with autosign's HTML push template |
| SMS | No | — (ACP could send the link by SMS later, AUT-372) |
| Embedded in ACP | Not documented | — |

## Decision

### 1. A provider-neutral signature layer, not two special cases

- **`SignatureRequest`** is ACP's own record of one request to sign one document. It has a `kind` (`WORKSHOP_ESTIMATE`, `CUSTOMER_PRIVACY_DECLARATION`), exactly one subject reference, ACP's status, the provider's external ids and the stored evidence.
- **`SignatureProviderPort`** (`createRequest`, `pushToClient`, `listClients`, `fetchStatus`, `listPendingAcknowledgement`, `downloadSignedDocument`, `acknowledge`) with **`AutosignAdapter`** as the only implementation. The adapter maps contract ↔ ACP and holds no business rules.
- **`SignatureSubjectHandler`** per kind (`EstimateSignatureHandler`, `PrivacyDeclarationSignatureHandler`): builds the document payload before sending and applies a completed signature to the domain in the same transaction as the status change (section 5.3). The core never imports estimate or consent services directly.
- Module layout: `src/signature/` (core, port, sync, evidence storage) and `src/integrations/autosign/` (adapter, HTTP client, contract DTOs, connection settings).

**Why generic:** both flows share connection resolution, credentials, polling, acknowledgement, evidence download and storage, retries, audit and UI states. Two special cases would duplicate all of that and would leave a second provider (or autosign's future webhooks) to be wired twice. The price is one indirection and a check constraint for "exactly one subject".

### 2. Tenant configuration: one `AutosignConnection` per autosign installation

autosign has one installation per company. A dealer group with several legal entities can therefore have several installations, and the connection is bound to the **controller / seller `LegalEntity`**, not only to the tenant.

- **`AutosignConnection`:** tenant, `legal_entity_id`, optional `site_ids[]` restriction, `base_url` (HTTPS only), `api_user_id`, `api_key_envelope`, `auth_scheme` (`BASIC`, the scheme AUTOSCAN's own integrations use), `enabled`, `enabled_kinds[]`, `max_total_document_megabytes` (default 10, mirrors the installation's limit), `default_client_id_by_site` (JSON map site → tablet/group UUID), `initiator_name` / `initiator_address` overrides (default: the legal entity's name and address), `last_sync_at`, `last_sync_outcome`, `paused_at` / `paused_reason`, `next_probe_at`, `retired_at`, `created_by`, timestamps.
- **Resolution:** a request uses the enabled connection of the estimate version's `legal_entity_id` (frozen at send) or of the consent's controller legal entity; with a `site_ids` restriction the request's site must be listed. No connection → the action is disabled with a reason (section 10), never a silent fallback to another company's installation.
- **Secret handling:** the API key is entered once in Settings and stored **envelope-encrypted** (AES-256-GCM, per-secret DEK, KEK `SECRET_ENCRYPTION_KEY`, AAD `autosign-connection:<tenantId>:<connectionId>`). `webhook-secret-envelope.ts` is moved to `common/crypto/secret-envelope.ts` with a caller-supplied context prefix; the webhook code keeps working unchanged. A missing KEK fails closed (503 with a stable code). The key is never returned by any API, never logged and never put in audit diffs; the UI shows "gespeichert, zuletzt geändert am …" and offers "Schlüssel ersetzen".
- **One API user per ACP connection.** Acknowledgement is scoped to the API user, so ACP must not share a `UserId` with incadea, BC or another system; otherwise one system's acknowledgement would hide folders from the other. The setup guide states this.
- **Base URL guard (SSRF):** the URL is tenant input. ACP already has a guard for tenant-entered webhook URLs: `checkWebhookUrl` and `isBlockedWebhookAddress` in `public-api/webhooks/webhook-target-policy.ts` (HTTPS only, port 443, no credentials, blocked private/loopback/link-local ranges) and the pinned-address transport in `webhook-network.ts`. They are moved to `common/net/outbound-target-policy.ts` with the context-specific messages as parameters, and the autosign client reuses them: `https` only, **port 443 only** (autosign's default port 1090 is reached through the dealer's reverse proxy or the Public Endpoint, never directly), DNS resolved and checked on every call, no redirects, connect/read timeouts 10 s / 30 s (60 s for document upload and download). A plain `http://servername.local:1090` installation is therefore **not** reachable from ACP by design (O1).
- **Connection test:** `GET /api/clients`. 200 → healthy and the tablet list is shown; 401 → "Zugangsdaten falsch"; network error → "nicht erreichbar".
- **Replacing an installation or API user.** Editing the key of a connection keeps its id. Moving a legal entity to another installation or API user creates a **new** connection; the old one is set `retired_at` (no new dispatches, still synced and reconciled) until all its requests are terminal, then it stops syncing. Two connections of a tenant can share an installation and API user during such a move; a folder that belongs to another connection of the same tenant is skipped without acknowledgement (section 5.2), so neither connection hides the other's folders.
- **Templates are ACP-side** (section 6.2); a per-tenant autosign `fileTemplateId` is needed only in the `1003` fallback (section 6.1).

### 3. Outbound document flow

#### 3.1 Folder identity and payload

- **One autosign folder per `SignatureRequest`**, `id = <signatureRequestId>`: the request's UUID in canonical lower-case form, no prefix, no PII. The path parameter is a plain `string` in the OpenAPI document, but `1004 InvalidId` shows that autosign checks a format it does not document (O19). **Assumption:** a canonical UUID passes that check. It uses only lower-case hex digits and hyphens, and autosign itself types `clientId` as `format: uuid`; the docs give no folder id example. ACP recognises its folders by the lookup `(tenant_id, connection_id, external_folder_id)`, never by an id prefix; `documentType.value = ACP_*` and the `acpRequestId` attribute are diagnostics only. If O19 shows that a prefix is allowed and useful (e.g. for autosign's filter pages), it can be added without a schema change, because `external_folder_id` is stored. ACP does **not** use autosign folder versions for business revisions. Reason: `signingDetails` does not name the version that was signed, so a re-`PUT` racing with a signature on the old content would make the evidence ambiguous. With one folder per request, the folder's first version id is pinned on the request (link channels: `versionId` from the `PUT` response; tablet channel: `version.id` from `GET signature-folder-info/{id}` right after the push, because that push returns no body), and a folder whose current `version.id` differs from it is treated as tampered (section 5.4).
- `referenceId`: `KV-2026-0012-v2` (estimate number and version) or `DSE-<templateVersionLabel>-<shortRequestId>`. `name`: "Kostenvoranschlag KV-2026-0012 (Version 2)" / "Datenschutzerklärung <Firmenname>". `date`: the estimate's issue date or the request date as a pure date (ADR-0045).
- `initiator`: the legal entity's name and address (or connection override). `signingLocation`: the site's city.
- `signatoryParties`: exactly **one** party, `id = "customer"`. Private customer: name = "Vorname Nachname", email = recipient email if any. Company customer: party = company name, `signee` = contact person when ACP knows one. ACP never sends a second party (no salesperson signature in v1), so `PartiallySigned` is not expected (still mapped, section 4).
- `documents`: exactly one document. KVA: `fileData` = the archived PDF bytes of the `SENT` version (`pdf_storage_key`, verified against `pdf_sha256` before upload). Privacy: `fileData` = the published template PDF plus `formFields` (section 6.2). `documentType.value` = `ACP_ESTIMATE` / `ACP_PRIVACY_DECLARATION` with a German `displayValue`.
- `attributes` (for autosign's internal filter pages, no PII): `acpRequestId`, `acpKind`, `acpTenant` (tenant slug), and for KVA `workshopOrderNumber` and `estimateNumber`.
- **Size check before upload:** document bytes ≤ `max_total_document_megabytes`. Larger → `FAILED` with `DOCUMENT_TOO_LARGE` and a visible reason; no call is made. **Assumption:** the limit counts decoded PDF bytes, not the base64 JSON body.

#### 3.2 When the call happens

- **Never inside the user's transaction.** The user action creates the `SignatureRequest` in status `PREPARING` in one transaction. For a KVA sent with signature, this is the existing send call: `POST /api/workshop/estimates/:versionId/send` gets an optional body field `signature { channel, clientId?, recipientEmail? }`; `commitSendVersionInTx` then sets `sent_channel = AUTOSIGN` (instead of `EMAIL` / `IN_PERSON` from `notifyCustomerByEmail`) and creates the request in the same transaction. `signature` and `notifyCustomerByEmail = true` are mutually exclusive (400 `ESTIMATE_SEND_CHANNEL_CONFLICT`), so the customer never receives two approval paths for one send. `POST …/signature-requests` (section 8.1) is only for a version that is already `SENT` (e.g. sent at the counter, signature added later). After commit it enqueues a Cloud Task `signature-dispatch` (signed payload, same guard pattern as PDF and outbox workers). The worker performs the outbound call(s) and moves the request to `SENT`.
- **KVA PDF dependency:** the estimate PDF is rendered asynchronously after send (ADR-0007). The dispatch worker requires `pdf_generated_at` and `pdf_sha256`; if the PDF is not ready it reschedules (backoff up to 10 minutes), and the PDF worker additionally wakes waiting dispatches when it archives an estimate PDF. A PDF generation error turns the request `FAILED` (`ESTIMATE_PDF_FAILED`).
- **Tablet channel:** `PUT /api/clients/{clientId}/signature-folders/{id}` (the docs say this "creates or updates" and opens the folder on the client). It returns no body, so the worker then reads `GET /api/signature-folder-info/{id}` and pins `version.id`; if that read fails, the request stays `PREPARING` with the push marked done, and the next dispatch attempt or the first poll pins the version (section 4). **Link channels:** `PUT /api/signature-folders/{id}`.

#### 3.3 Idempotency of outbound calls

- autosign has no idempotency key. ACP's folder id is deterministic per request, so a retry targets the same folder.
- Before **retrying** a `PUT` whose outcome is unknown (timeout, connection reset, 5xx), the worker first calls `GET /api/signature-folder-info/{id}`. If the folder exists, ACP adopts its `version.id` and treats the creation as done instead of sending a second `PUT`, because a repeated `PUT` may create a second version (O3). Only a 404 leads to a new `PUT`.
- Error codes on `PUT` (P3): on `3000 SignatureFolderAlreadySigned` or `3009 ConcurrentModification` the worker does not interpret the code; it reads `signature-folder-info/{id}` and decides from the observed state like any other unknown outcome (folder exists → adopt and process it like a poll entry; 404 → `3009` is retried, `3000` becomes `FAILED` `PROVIDER_REJECTED`). Check-before-retry, not the error name, protects against duplicates.
- **Re-push to a tablet** and **"Neu senden"** create a **new** `SignatureRequest` (new folder) and cancel the old one in ACP (section 4), until O3 confirms that re-pushing an unchanged folder is version-neutral.

#### 3.4 Remote link delivery

- The link is `signingExternalUrl` from the `PUT` response. Without `ExternalBaseUrl` on the installation it is absent; the link channels are then disabled for that connection ("Externe Unterschrift in autosign nicht eingerichtet").
- **ACP sends the link email through `NotificationOutbox`** with new transactional templates `ESTIMATE_SIGNATURE_LINK` and `PRIVACY_DECLARATION_SIGNATURE_LINK` (DE/EN, legal entity sender, existing contact guard and suppression; ADR-0025 §6 and the consent spec's sending contract). Rationale: one sender, one suppression list, one audit trail, the workshop's branding, and the outbox's retry and replay. autosign's `email-pushes` stays a documented alternative (section "Alternatives") if a tenant has no ACP mail provider.
- **"Link übergeben"** (`LINK_HANDOUT`) shows the link once as text and QR code for the advisor (e.g. to send it by messenger); ACP sends nothing.
- The signing URL is a bearer capability. ACP stores it **envelope-encrypted** on the request (needed for "Erinnerung senden"), never logs it, and erases the envelope when the request reaches a terminal state.
- **Reminder** ("Erinnerung senden") re-enqueues the same link email with a new outbox idempotency key, at most once per 24 h per request and at most 3 times, audited.

### 4. ACP status model and mapping

```text
PREPARING ──dispatch ok / first observation──▶ SENT ──autosign 3──▶ PARTIALLY_SIGNED
    │                       │  │                     │
    │                       │  └──autosign 1──▶ SIGNED (terminal)
    │                       └──autosign 2──▶ EXPIRED (terminal)
    ├──terminal dispatch error──▶ FAILED (terminal; a later autosign 1 is stored as a late signature)
    └─(any non-terminal)──ACP cancel──▶ CANCELLED (terminal; a later autosign 1 is stored as a late signature)
```

| autosign observation | ACP status | Side effects |
| --- | --- | --- |
| `PUT` succeeded and version pinned | `PREPARING → SENT` | `external_version_id`, `sent_at`; link email queued for `LINK_EMAIL` |
| Any observation of a `PREPARING` request (the `PUT` succeeded but `SENT` was never written, e.g. worker crash) | `PREPARING → SENT`, then as below in the same transaction | version pinned from the observed `version` (or `versions[0]`), `DISPATCHED` event with `adopted = true`; the pending dispatch task becomes a no-op |
| `0` Pending | unchanged (`SENT`) | `last_observed_at` only; **never acknowledged** (autosign accepts acknowledgements only for (partially) signed or expired folders, P4) |
| `3` PartiallySigned | `SENT → PARTIALLY_SIGNED` | logged as unexpected (ACP sends one party); acknowledge `Success` (the acknowledgement is reset when a further party signs, so the final `Signed` is seen again) |
| `1` Signed | `SENT / PARTIALLY_SIGNED → SIGNED` | evidence download, subject handler applies (section 5.3), acknowledge `Success` |
| `1` Signed on a `CANCELLED` or `FAILED` request | stays `CANCELLED` / `FAILED`, `late_signature_at` set | evidence stored, **no** domain effect, advisor alert, acknowledge `Success` with message "superseded in ACP" (a `FAILED` request can be signed if a `PUT` with unknown outcome did create the folder) |
| `2` Expired | `SENT / PARTIALLY_SIGNED → EXPIRED` | acknowledge `Success`; KVA: the version stays `SENT` in ACP until its own `valid_until` |
| `version.id` ≠ pinned version (request not `PREPARING`) | unchanged, `integrity_alert` | acknowledge `Error` ("version changed outside ACP"), admin alert, no domain effect |
| folder belongs to another connection of the same tenant (section 2, replacement) | — | no acknowledgement; that connection's own sync processes it |
| folder unknown to ACP (no row for `(tenant, folder id)` in any connection) | — | acknowledge `Ignored` |
| `400` on create with `1000`, `1001`, `1002`, `1003`, `1004`, `1006`, an HTTP status code, or no parsable body; `404` without a code on the link `PUT` | `FAILED` (`PROVIDER_REJECTED`, autosign `code` stored) | alert; no retry; `1003` and `1004` additionally raise a Sentry alert, because they mean the template or id rule is wrong for this installation (O10, O19) |
| `1005 DocumentsTotalSizeExceeded` | `FAILED` (`DOCUMENT_TOO_LARGE`) | the installation limit is lower than the connection's `max_total_document_megabytes`; the admin is told to align the setting |
| `2000 ClientNotRegistered`, or `404` without a code, on tablet push | `FAILED` (`CLIENT_UNKNOWN`) | "Tablet nicht mehr registriert"; the tablet picker reloads `GET /api/clients` |
| `3005 ExternalBaseUrlMissing` | `FAILED` (`EXTERNAL_LINKS_DISABLED`) | link channels disabled for the connection until the next successful connection test |
| `3006`, `3007`, `3008` (`email-pushes`, fallback only) | `FAILED` (`PROVIDER_EMAIL_FAILED`) | only if the tenant uses autosign `email-pushes` (O16) |
| `3009 ConcurrentModification` | unchanged | read folder info, then retry (section 3.3) |
| `3004 InvalidStateForAcknowledgement` on acknowledge | unchanged | not expected, because `Pending` is never acknowledged; re-read the folder info and log the state, the next poll decides |
| `401` / `403` | unchanged, connection `paused` | admin alert; all dispatches of the connection wait; resumed by the health probe (section 5.5) |
| `5xx`, timeout | unchanged, retry with backoff | after 24 h or 8 attempts → `FAILED` (`PROVIDER_UNAVAILABLE`) |

ACP-only transitions (no autosign call, because autosign has no cancel):

| Trigger | Transition | `cancel_reason` |
| --- | --- | --- |
| A newer estimate version is sent (supersession, same transaction as `commitSendVersionInTx`) | open requests of the superseded version → `CANCELLED` | `ESTIMATE_SUPERSEDED` |
| The version is decided through another channel (link, advisor-recorded approve or decline) | open requests → `CANCELLED` | `ESTIMATE_DECIDED` |
| The version is past `valid_until` and a single-folder refresh shows the folder not signed (reconcile job, section 5.4) | open requests → `CANCELLED` | `ESTIMATE_EXPIRED` |
| Advisor "Anfrage zurückziehen" | → `CANCELLED` | `WITHDRAWN` |
| "Neu senden" / re-push | old → `CANCELLED`, new request created | `REPLACED` |
| A newer privacy template version is published with `requires_resign` | open privacy requests on the old version → `CANCELLED` | `TEMPLATE_SUPERSEDED` |

**Estimate expiry is lazy today.** `expireDueEstimateVersions` (`workshop-estimate-version-expiry.ts`) and `expireIfPastValidity` in the approval service flip `SENT` → `EXPIRED` only when a version is read or an advisor decision is recorded; there is no expiry job and no event. ACP therefore does **not** cancel signature requests inside the lazy expiry (a page view must not decide a signature that is already made but not yet polled). Instead the hourly reconcile job finds open estimate requests whose version is past `valid_until`, refreshes the folder once and cancels only if it is not signed. A signature made in time is accepted even if the version was already flipped to `EXPIRED` (section 5.3).

Rules: transitions are guarded conditional updates (ADR-0011) on `(id, status, row_version)`; terminal states never change; observations are idempotent (section 5.2). **Limitation:** a cancelled folder can still be signed in autosign until it expires there. ACP stays authoritative and never applies such a signature; the UI tells the advisor. O3 asks AUTOSCAN for a real void.

**Customer decline.** autosign has no decline. A customer who refuses on the tablet closes the folder; the advisor records the decline through the existing advisor decision (`IN_PERSON`), which cancels the request (`ESTIMATE_DECIDED`). Remote customers can still use ACP's own approval link page where it is enabled (ADR-0025 §7).

### 5. Sync: polling with acknowledgement, plus reconciliation

#### 5.1 Why not webhooks

autosign documents no webhooks. Its documented integration contract is "poll pending folders, process statelessly, acknowledge". ACP follows that contract. A useful side effect: there is **no unauthenticated inbound endpoint**, no shared webhook secret and no `SystemPrismaService` allowlist entry; every sync step runs inside a known tenant context.

#### 5.2 Polling job

- New cron job `autosign-signature-sync`, every **2 minutes** (`*/2 * * * *`, Europe/Vienna; the registry, Scheduler table and Terraform drift test are updated together). It runs under the existing per-job session-level lock (`withCronJobLock`, `scheduler/cron-job-advisory-lock.ts`), so two runs of the job never overlap, and uses `runForEachTenant` over the enabled, unpaused and non-retired connections. The HTTP calls run outside any database transaction. The sync can still overlap with the reconcile job and a manual "Status aktualisieren" on the same folder; that is safe because the observation key is written in the same transaction as the transition (step 4), so the second writer hits the unique key, rolls back and only re-acknowledges.
- Per connection: `GET /api/signature-folder-infos?acknowledgement-pending=true`. For each entry:
  1. Folder of another connection of this tenant → skip, no acknowledgement. Not an ACP folder at all → acknowledge `Ignored`. Status `Pending` → record `last_observed_at`, never acknowledge.
  2. Compute an **observation key** = SHA-256 of `(folder id, version.id, status, sorted signingDetails[].signatoryPartyId + clientTime)` and **read** whether an `APPLIED` `SignatureRequestEvent` with that key exists. If it does, the observation was applied and committed → go straight to step 5 (acknowledge again). Nothing is written in this step.
  3. For `Signed`: download evidence **before** the domain transaction (section 7.1). Object writes are create-only with deterministic keys, so a retry finds them.
  4. One database transaction: insert the `APPLIED` `SignatureRequestEvent` with the observation key (unique per request), guarded status transition, evidence columns, subject handler, domain events, audit. The key exists **only if** the transition committed; a failure in step 3 or 4 leaves no key, so the next poll or the reconcile job retries the whole observation. A unique-key conflict here means a concurrent writer applied it first → roll back and continue with step 5.
  5. Acknowledge (signed, partially signed or expired folders only): `Success` after commit; `RecoverableError` (message = stable ACP error code, no PII) when step 3 or 4 failed, so the folder stays pending and the next run retries; `Error` only for integrity alerts.
- **Out-of-order and duplicates.** Polling returns state snapshots, not events, so there is no event ordering to restore. Monotonic transition rules (section 4) make a stale snapshot (e.g. `PartiallySigned` read after `Signed` was applied) a no-op. The observation key, committed together with the transition, makes repeated snapshots idempotent. If the acknowledgement call fails after commit, the next poll sees the same folder, finds the committed key, and only re-acknowledges. If the commit itself failed, there is no key and the observation is applied again.
- **List size.** No pagination is documented (O6). The job caps processing at 50 folders per connection per run and records a backlog metric; after acknowledgement the pending list shrinks.

#### 5.3 Applying a completed signature (subject handlers)

`EstimateSignatureHandler.applySigned(tx, request, evidence)`:

1. Lock the `WorkshopEstimateVersion`. It must be `SENT`, or `EXPIRED` by the lazy expiry, and `signed_at` (the trusted signing time, see below) must be ≤ `valid_until`. Otherwise → treat as a late signature (stored, not applied, advisor alert).
2. Write `WorkshopEstimateApproval` through a new transaction-accepting method `WorkshopEstimateApprovalService.recordSignatureDecisionInTx(tx, request, evidence)`. `recordAdvisorDecision` cannot be reused by the worker: it resolves site context and a staff actor from the request context, runs `expireIfPastValidity` and opens its own transaction. The new method takes tenant and site from the `SignatureRequest`, has no staff actor (actor = system, `signature_request_id` set), skips the lazy expiry, and shares the decision-writing validation with `writeDecision`. Fields: `channel = AUTOSIGN` (new enum value), `decision = APPROVED`, `decided_at = signed_at`, `content_sha256 = version.snapshot_sha256`, `pdf_sha256 = version.pdf_sha256` (the bytes ACP sent), `legal_text_version` / `legal_text_sha256` from the version, `typed_full_name = signee`, `recipient_email = signingDetails.email`, `signature_request_id` (new nullable FK). The unique `(tenant_id, workshop_estimate_version_id)` guarantees one decision per version; a conflict means another channel won → the request becomes `CANCELLED (ESTIMATE_DECIDED)` with the late-signature marker.
3. Guarded `SENT → APPROVED`, or the new guarded `EXPIRED → APPROVED` that only this method may use and only when `signed_at ≤ valid_until`, and the existing `workshop_estimate.decided.v1` domain event, so all existing consumers (follow-up wake-up, webhooks, realtime) work unchanged.

`PrivacyDeclarationSignatureHandler.applySigned(tx, request, evidence)`: section 6.4.

**`clientTime` is device-supplied.** ACP stores `signing_client_time` (raw `clientTime`, display and evidence only), `signed_observed_at` (server time of the poll) and `signed_at`, the **trusted signing time** used for every decision (estimate validity, consent `occurred_at`):

- **Tablet channel** (the dealer's own registered devices): `signed_at = clientTime`, clamped to `[sent_at, signed_observed_at]`.
- **Link channels** (the customer's own browser): `signed_at = signed_observed_at`. A customer could set the device clock back, so the client time never decides validity. Consequence: a link signature made in the last minutes before `valid_until` but polled after it is a late signature; the advisor sees it and can record the decision (`IN_PERSON`) or send a new version.
- A clamped value is flagged in the evidence. Consent ordering does not rely on `signed_at` at all (section 6.4).

#### 5.4 Reconciliation

- Job `autosign-signature-reconcile`, hourly (same `withCronJobLock`): for every request in `PREPARING` (dispatch done or unknown), `SENT` or `PARTIALLY_SIGNED` whose `last_observed_at` is older than 30 minutes, and for every open estimate request whose version is past `valid_until`, `GET /api/signature-folder-info/{id}` and process it like a poll entry (`Pending` is never acknowledged). An open estimate request past `valid_until` whose folder is not signed is then cancelled (`ESTIMATE_EXPIRED`, section 4). This covers a missed acknowledgement queue, a manual acknowledgement in autosign by mistake, or the pending filter not returning a folder (O6).
- The same job retries evidence downloads for `SIGNED` requests whose evidence is incomplete, and checks `version.id` against the pinned version (integrity alert, section 4).
- **"Status aktualisieren"** on a request runs the same single-folder path synchronously (throttled: once per 30 s per request).

#### 5.5 Failure handling, dead letter and alerting

- Outbound dispatch: Cloud Tasks retry with exponential backoff (30 s → 10 min). Terminal failures and "retries exhausted" become `FAILED` with `last_error_code` / `last_error_type` (autosign's `code` and `type`, never the free-text `message` when it could contain payload data). `FAILED` is the dead-letter state: visible on the order or customer, listed under Settings → autosign → "Fehlgeschlagene Anfragen", with "Erneut versuchen" (creates a new request).
- Connection health: three consecutive sync failures or any 401/403 set `paused_at` and notify OWNER/ADMIN through the existing staff notification channel (ADR-0033). Dispatches of a paused connection wait; the UI shows "autosign-Verbindung unterbrochen".
- **Health probe and auto-resume.** A paused connection is not synced, but each sync run probes it with `GET /api/clients` on a backoff schedule (5, 15, 30 minutes, then hourly). A `200` clears `paused_at`, records the resume (audit, staff notification) and the next run syncs and dispatches normally; nothing is lost while paused because autosign keeps folders acknowledgement-pending. "Verbindung testen" in Settings and replacing the key run the same probe immediately.
- Metrics and logs (ADR-0015, ADR-0027 trace ids): per connection `sync_duration`, `pending_backlog`, `signed_applied`, `late_signatures`, `integrity_alerts`, `dispatch_failures` by code. Sentry alerts on integrity alerts, `PROVIDER_REJECTED` and paused connections.

### 6. DSGVO declaration: how values reach ACP

#### 6.1 Decision: structured form fields, filled by the customer

autosign returns every AcroForm field value of the signed document. ACP therefore lets the **customer** choose each optional consent on the tablet or remote page and reads the result back. The alternative, an advisor-selected scope before sending with a static PDF, is rejected: it turns the customer's signature into a confirmation of the advisor's choice, makes granularity hard to prove (Art 7(2)), and invites pre-ticked choices.

- **Pflicht-Datenschutzhinweis** is information: the template contains the notice text; **the signature on the notice confirms receipt** (engineering default, O11). An optional `NOTICE` checkbox `ACP~Notice~Received` is supported by the manifest so that O11 can switch to an explicit checkbox without a schema change; if present, it must be required and `"true"` on return. The notice produces a `CustomerPrivacyNoticeReceipt`, never a consent.
- **Optional consents:** one checkbox per (purpose, channel), e.g. `ACP~Consent~SERVICE_REMINDER~EMAIL`, using the existing `CustomerConsentPurpose` × `CustomerConsentChannel` values. They are **never prefilled** (ACP sends no `formFields` entry for them), never required, and separated visually from the notice.
- **Control fields** (hidden, read-only, prefilled by ACP): `ACP~RequestId`, `ACP~TemplateVersionId`, `ACP~ControllerLegalEntityId`. ACP checks on return that they equal the request; a mismatch is an integrity alert.
- **Prefilled customer data** (read-only): name, address, email. ACP does not collect new master data from the form in v1 (no `CONTACT_CREATE`-style flow).
- The incadea field scheme (`Privacy~CL_…~F_…`) is **not** used: it encodes incadea consent levels and field numbers that have no meaning in ACP.
- **Risk `1003 NonReadonlyFormFieldsNotAllowed`.** The demo OpenAPI document lists this error without a condition. It may refuse `fileData` PDFs with editable fields (incadea's DSE uses cloud-configuration templates, profile P7), or only `formFields` entries without `readonly: true`. ACP's design needs editable consent checkboxes, so slice 0 verifies on the demo installation which of the two applies (O10). Fallback if uploaded forms are refused: the fillable PDF is placed in the dealer's autosign cloud configuration and referenced by `fileTemplateId`; ACP keeps a byte-identical copy of the published template version, stores its SHA-256 and, on every signed result, checks that the returned field set equals the manifest. ACP's version record stays the legal source of the text (section 6.2); the autosign template is only the delivery copy.

#### 6.2 Templates are ACP-owned and versioned

- `PrivacyDeclarationTemplate` per controller legal entity and customer type (`PRIVATE` / `COMPANY`, mirroring autosign's `DATAPRIVACY.pdf` / `DATAPRIVACY_COMPANY.pdf` split), with `PrivacyDeclarationTemplateVersion` rows: `DRAFT → PUBLISHED → RETIRED`, version label, language, `requires_resign`, the fillable PDF (uploaded by OWNER/ADMIN, stored immutably with SHA-256) and a **field manifest** `[{ pdf_field, kind: NOTICE | CONSENT | CONTROL | PREFILL, purpose?, channel?, required, text_snapshot }]`.
- **Why ACP-side and not autosign's `fileTemplateId`:** the exact consent text and its hash must be provable per version (Art 7(1)); autosign returns only field values, not the text next to them; and an autosign cloud template can be changed in AUTOSCAN's partner portal without ACP noticing. ACP's PDF pipeline (Playwright HTML → PDF) cannot produce AcroForm fields, so the workshop (or ACP with legal) supplies the fillable PDF. In the `1003` fallback (section 6.1) the same file is also uploaded to the autosign cloud configuration under `ACP-DSE-<templateVersionId>.pdf`; a new ACP version always gets a new file name, so an autosign template is never edited in place.
- **Publishing validates** the PDF with `pdfjs-dist` (already a dependency): every manifest field exists with the right type (checkbox for `CONSENT`, and for `NOTICE` if the version has one), no consent checkbox has a default "on" value, the control fields exist and are hidden, and every `CONSENT` field has a non-empty `text_snapshot` matching the visible wording (reviewed by the publisher; ACP stores it as the consent `text_snapshot`).
- `notice_text_version` and `consent_text_version` of a published version are immutable; a text change is a new version.

#### 6.3 Where the flow starts

- **Customer record** (consent tab): "DSGVO unterschreiben" with channel tablet / link by email / link handout.
- **Intake and KVA at the counter:** when the customer has no current declaration for the order's controller, the order page and the estimate send dialog show a hint and offer "DSGVO am Tablet mitsenden". Because autosign cannot combine a PDF form with other documents (profile P7), this creates a **second, separate** request pushed to the same tablet right after the KVA folder (O8: tablet queue behaviour). The privacy request records the `workshop_order_id` as context only.
- At most one open privacy request per (customer, controller); a new one cancels the old (`REPLACED`).

#### 6.4 Write-back on `Signed`

In the sync transaction, after the evidence is stored:

1. Verify control fields and that the returned field set contains every manifest field. Unknown extra fields are stored in the evidence but ignored.
2. Insert **one `CustomerPrivacyNoticeReceipt`**: controller, customer, template version, `notice_text_version`, `notice_sha256` (SHA-256 of the published template PDF, which contains the notice text), language, `supplied_at = signed_at`, `source = SIGNATURE`, `delivery_channel` (`TABLET` / `LINK_EMAIL` / `LINK_HANDOUT`, the request's channel), `signature_request_id`, evidence reference. These are the fields the consent spec requires (notice version, hash, language, delivery channel and evidence).
3. **Newer choices win.** The effective consent state is the latest server sequence (consent spec), so applying a declaration late could otherwise undo a newer choice: a customer signs a grant at 10:00, unsubscribes at 10:05, and the sync applies the grant at 10:30. Before writing a (purpose, channel), ACP checks the ledger: if any event for this controller, customer, purpose and channel was **recorded after the request's `sent_at`** by another source, the field is not applied, listed in the evidence as `NOT_APPLIED_NEWER_CHOICE` and shown to the advisor. This is deliberately conservative: a newer recorded choice, grant or withdrawal, is never overridden by a declaration that was open at the same time.
4. For each remaining `CONSENT` field, through the consent service's ledger write (same state-row lock, revision increment, audit and `stampProofChainRetainUntil` path as `recordCommunicationEvent`, without the staff `expected_revision` check because the customer is the actor):
   - `"true"` → `GRANTED`, `basis = CONSENT`, `source = SIGNATURE` (new enum value), `text_version` = template version, `text_snapshot` = the manifest text, `text_language`, `occurred_at = signed_at`, `evidence = { signature_request_id, folder_id, version_id, signed_pdf_sha256, evidence_json_sha256, signee, signing_location, client_name }`, `signature_request_id` (new nullable FK), `idempotency_key = sig:<requestId>:<purpose>:<channel>`.
   - `"false"` or absent while the current state for that purpose/channel is `GRANTED` → `REVOKED` with the same evidence (**the latest signed declaration is the customer's current choice**; O13 asks PO/legal to confirm).
   - `"false"` while not granted → no ledger event; the declined choice is visible in the request's evidence.
5. Domain event `customer_privacy_declaration.signed.v1` (payload: request id, customer id, controller id, template version id; no names or values) for realtime and future consumers.

A contact point needed for an email consent is resolved like today (`resolveContactPoint`); if the customer has no email, an email consent is stored without a contact point only if the ledger rules allow it, otherwise it is skipped and listed in the evidence as `NOT_APPLIED_NO_CONTACT` (shown to the advisor).

#### 6.5 New declaration version and revocation

- Publishing a version with `requires_resign = true` marks customers whose latest receipt for that controller references an older version as **"Neue Fassung offen"** (computed, not stored). Existing consents stay valid unless the new version changes a purpose's meaning, which is a legal judgement per version (O14). Intake shows the hint; a list filter "DSGVO veraltet" helps campaigns.
- **Revocation** does not need autosign. It uses the existing paths: staff "Einwilligung widerrufen" in the consent panel and the public unsubscribe token. Both append `REVOKED` events. The signed proof of the original grant stays retained under the proof-chain rule; the history shows grant (with "Nachweis" link) and revocation in sequence.
- Notice receipts are never "revoked"; a newer receipt supersedes the older one for the "current version" computation.

### 7. Document persistence

#### 7.1 Decision: store the signed PDF and an evidence manifest in ACP

- After `Signed`, the worker downloads `GET /api/signature-folders/{id}/version/{versionId}/signed-document` (version-pinned), checks the `%PDF-` magic bytes and a size cap (25 MB), and publishes it with `PdfStorage.publishImmutableObject` to the tenant PDF bucket under `signatures/<tenantId>/<requestId>/signed.pdf` (create-only, SHA-256, generation).
- It also stores an **evidence manifest** (JSON, create-only) under `…/evidence.json`: the full `signature-folder-info` response of that observation, the request payload metadata ACP sent (without `fileData`, but with the SHA-256 of the document bytes and the `formFields` sent), ACP's observation timestamps, and the adapter version. Its SHA-256 is stored on the request.
- **Why not only an external reference:** autosign keeps folders in an on-premises database with no documented retention, its internal pages are meant to be blocked externally, archiving is optional, and a connection can be removed when a dealer stops using autosign. Art 7(1) and the estimate retention (3/7 years) require proof that ACP can produce on its own. Storage cost is small (one PDF per signature).
- Retention: KVA evidence takes the version's `retain_until` and `legal_hold` (ADR-0025 §10, extended at `INVOICED` like the version). Privacy evidence follows the consent proof chain (`stampProofChainRetainUntil`; receipts at least as long as the newest consent that references them). Deletion after expiry uses the existing retention purge pattern; never a re-download or re-render. Implemented in AUT-2738 as the daily cron `autosign-evidence-purge`; operations: [runbook](../05-Runbooks/autosign-integration.md), dealer setup: `docs-site/integrations/autosign.mdx`.
- No separate autosign audit certificate is documented (O5). If AUTOSCAN confirms one, it is stored next to the manifest.

### 8. API, events and permissions

#### 8.1 Internal API (session auth, OpenAPI contract-first per ADR-0010)

| Route | Purpose | Permission |
| --- | --- | --- |
| `GET /api/settings/integrations/autosign/connections` | List connections (no secrets) | `settings.integrations.autosign.manage` (new, OWNER/ADMIN) |
| `POST /api/settings/integrations/autosign/connections` / `PATCH …/:id` | Create / edit (key write-only) | same |
| `POST …/:id/test` | Connection test (`GET /api/clients`) | same |
| `GET …/:id/clients` | Tablets and groups with `active` | `workshop.estimate.signature.request` or `customer.privacy.signature.request` |
| `GET …/:id/failed-requests` | Dead-letter list | `settings.integrations.autosign.manage` |
| `POST /api/workshop/estimates/:versionId/send` (changed) | Existing send; new optional body field `signature { channel, clientId?, recipientEmail? }`, mutually exclusive with `notifyCustomerByEmail: true` (section 3.2) | `workshop.estimate.send` and `workshop.estimate.signature.request` |
| `POST /api/workshop/estimates/:versionId/signature-requests` | For an already `SENT` version. Body `{ channel: TABLET \| LINK_EMAIL \| LINK_HANDOUT, clientId?, recipientEmail? }` | `workshop.estimate.signature.request` (new; OWNER, ADMIN, SALES like `workshop.estimate.send`; TECH denied) |
| `GET /api/workshop/estimates/:versionId/signature-requests` | Requests of a version, newest first | `workshop.estimate.read` |
| `POST /api/customers/:id/privacy-declarations/signature-requests` | Body `{ controllerLegalEntityId, channel, clientId?, recipientEmail?, workshopOrderId? }`; the template version is the current published one for the customer type | `customer.privacy.signature.request` (new; OWNER, ADMIN, SALES) |
| `GET /api/customers/:id/privacy-declarations` | Receipts, requests and current-version state per controller | `customer.consent.read` |
| `GET /api/signature-requests/:id` | Detail incl. evidence metadata | read permission of its subject |
| `POST /api/signature-requests/:id/refresh` | Single-folder sync (throttled) | request permission of its kind |
| `POST /api/signature-requests/:id/remind` | Re-send the link email | same |
| `POST /api/signature-requests/:id/replace` | "Neu senden" (new request, old cancelled) | same |
| `POST /api/signature-requests/:id/withdraw` | Cancel in ACP | same |
| `GET /api/signature-requests/:id/signed-document` | Stream the stored signed PDF (short-lived read link as for estimates) | read permission of its subject |
| `POST/GET /api/settings/privacy-declaration-templates…` | Upload, validate, publish, retire template versions | `settings.integrations.autosign.manage` plus `customer.consent.record` |

All mutating routes take an `Idempotency-Key` header (stored on the request as `client_request_key`, unique per tenant) so a double click creates one request. Customer-facing evidence reads apply the consent spec's controller and site guards.

#### 8.2 Outbound calls (adapter only)

`PUT /api/signature-folders/{id}`, `PUT /api/clients/{clientId}/signature-folders/{id}`, `GET /api/clients`, `GET /api/signature-folder-info/{id}`, `GET /api/signature-folder-infos?acknowledgement-pending=true`, `GET /api/signature-folders/{id}/version/{versionId}/signed-document`, `POST /api/signature-folders/{id}/acknowledgements`. Headers: `Authorization: Basic …`, `Content-Type: application/json`, `Accept: application/json` (Assumption: the API serves JSON for `application/json`; the operation objects list `text/plain` and `application/json` response types).

#### 8.3 Inbound webhook

**None in v1** (section 5.1). If AUTOSCAN later offers callbacks, they only *wake* the existing sync for one folder (`POST /api/integrations/autosign/connections/:connectionId/notify`, authenticated as that provider specifies); the poll result stays the source of truth, so a forged or replayed callback cannot change state.

#### 8.4 Domain events

| Event | Emitted when | Consumers |
| --- | --- | --- |
| `signature_request.status_changed.v1` (new) | Every ACP status change | Realtime (ADR-0001) for order and customer pages; ADR-0042 webhook fan-out (payload: ids, kind, status, timestamps; no PII) |
| `workshop_estimate.decided.v1` (existing) | Estimate approved via autosign | Existing consumers unchanged |
| `customer_privacy_declaration.signed.v1` (new) | Privacy write-back committed | Realtime; future marketing eligibility caches |

`DomainEvent.site_id` is required: estimate requests use the estimate's site; privacy requests use the site of the requesting staff member's active site at creation (stored on the request).

#### 8.5 Sequence diagrams

**(1) Send a KVA to autosign and update its status**

```mermaid
sequenceDiagram
    autonumber
    actor A as Advisor
    participant W as core-web
    participant API as core-api
    participant DB as Postgres
    participant Q as Cloud Tasks
    participant P as PDF worker / GCS
    participant AS as autosign API
    participant CR as Cron autosign-signature-sync

    A->>W: Send KVA, channel "Tablet"
    W->>API: POST /workshop/estimates/:v/send {signature: {channel: TABLET, clientId}}
    API->>DB: tx: version DRAFT→SENT (sent_channel AUTOSIGN), SignatureRequest PREPARING, audit
    API->>Q: enqueue pdf + signature-dispatch
    Q->>P: render & archive PDF (sha256)
    P-->>Q: wake signature-dispatch
    Q->>API: signature-dispatch(requestId)
    API->>AS: PUT /api/clients/{tablet}/signature-folders/{requestId} (PDF base64)
    AS-->>API: 200 (no body)
    API->>AS: GET /api/signature-folder-info/{requestId}
    AS-->>API: {version.id, status 0}
    API->>DB: PREPARING→SENT, pin version.id, event status_changed
    Note over AS: Customer signs on tablet
    CR->>AS: GET /api/signature-folder-infos?acknowledgement-pending=true
    AS-->>CR: [{id: requestId, status: 1 Signed, signingDetails, version}]
    CR->>AS: GET .../version/{versionId}/signed-document
    CR->>P: store signed.pdf + evidence.json (create-only, sha256)
    CR->>DB: tx: APPLIED event (observation key), request→SIGNED, WorkshopEstimateApproval(AUTOSIGN), version SENT→APPROVED, workshop_estimate.decided.v1, audit
    CR->>AS: POST /api/signature-folders/{requestId}/acknowledgements {status: 0}
    DB-->>W: realtime: badge "Unterschrieben", PDF download
```

**(2) Sign the privacy declaration and write it back to the customer**

```mermaid
sequenceDiagram
    autonumber
    actor A as Advisor
    actor C as Customer
    participant API as core-api
    participant DB as Postgres
    participant AS as autosign
    participant CR as Cron sync
    participant S as GCS

    A->>API: POST /customers/:id/privacy-declarations/signature-requests (LINK_EMAIL)
    API->>DB: tx: SignatureRequest PREPARING (template version, controller), audit
    API->>AS: (dispatch task) PUT /api/signature-folders/{requestId} (template PDF + read-only prefill + hidden control fields)
    AS-->>API: {versionId, signingExternalUrl}
    API->>DB: tx: SENT, url envelope, NotificationOutbox PRIVACY_DECLARATION_SIGNATURE_LINK
    API-->>C: email with signing link (outbox worker, contact guard)
    C->>AS: opens link, ticks optional consents, signs
    CR->>AS: GET signature-folder-infos?acknowledgement-pending=true
    AS-->>CR: status 1, signedDocument.formFields[]
    CR->>CR: verify control fields vs request and manifest
    CR->>AS: GET signed-document (version-pinned)
    CR->>S: signed.pdf + evidence.json
    CR->>DB: tx: APPLIED event (observation key), SIGNED, CustomerPrivacyNoticeReceipt, CustomerConsent GRANTED/REVOKED per field unless a newer choice exists (source SIGNATURE, text snapshot, evidence), state revision++, customer_privacy_declaration.signed.v1, audit
    CR->>AS: POST acknowledgements {status: 0}
```

### 9. Domain and data model (expand-only)

New enums: `SignatureProvider { AUTOSIGN }`, `SignatureRequestKind { WORKSHOP_ESTIMATE, CUSTOMER_PRIVACY_DECLARATION }`, `SignatureRequestChannel { TABLET, LINK_EMAIL, LINK_HANDOUT }`, `SignatureRequestStatus { PREPARING, SENT, PARTIALLY_SIGNED, SIGNED, EXPIRED, CANCELLED, FAILED }`, `SignatureRequestEventType { CREATED, DISPATCHED, LINK_QUEUED, REMINDED, OBSERVED, EVIDENCE_STORED, APPLIED, ACKNOWLEDGED, CANCELLED, FAILED, LATE_SIGNATURE, INTEGRITY_ALERT }`, `PrivacyDeclarationTemplateStatus { DRAFT, PUBLISHED, RETIRED }`, `PrivacyTemplateCustomerType { PRIVATE, COMPANY }`.

Enum additions to existing enums: `EstimateApprovalChannel.AUTOSIGN`, `EstimateSendChannel.AUTOSIGN`, `CustomerConsentSource.SIGNATURE`.

| Model | Key fields | Relations and constraints |
| --- | --- | --- |
| `AutosignConnection` | see Decision §2 | `[tenant_id, legal_entity_id] → LegalEntity`; `@@unique([tenant_id, id])`; at most one **enabled, non-retired** connection per (tenant, legal entity) (partial unique index); `@@index([tenant_id])` |
| `SignatureRequest` | `id`, `tenant_id`, `site_id`, `legal_entity_id`, `provider`, `connection_id`, `kind`, `workshop_estimate_version_id?`, `workshop_order_id?`, `customer_id`, `privacy_template_version_id?`, `channel`, `target_client_id?` (uuid), `recipient_email?`, `status`, `cancel_reason?`, `external_folder_id`, `external_version_id?`, `external_status?`, `document_sha256`, `signing_url_envelope?`, `sent_at?`, `last_observed_at?`, `signed_at?`, `signed_observed_at?`, `signing_client_time?`, `expired_at?`, `cancelled_at?`, `late_signature_at?`, `integrity_alert_at?`, `signee_name?`, `signee_email?`, `signing_location?`, `signing_client_id?`, `signing_client_name?`, `signing_client_time_zone?`, `signed_pdf_bucket/key/generation/sha256?`, `evidence_key?`, `evidence_sha256?`, `dispatch_attempts`, `next_dispatch_at?`, `last_error_code?`, `last_error_type?`, `last_ack_status?`, `last_acked_at?`, `remind_count`, `last_reminded_at?`, `client_request_key?`, `retain_until?`, `legal_hold`, `row_version`, `created_by_user_id?`, timestamps | composite tenant FKs to `Site`, `LegalEntity`, `AutosignConnection`, `WorkshopEstimateVersion`, `WorkshopOrder`, `Customer`, `PrivacyDeclarationTemplateVersion` (all `onDelete: Restrict`); **CHECK** `(kind = 'WORKSHOP_ESTIMATE') = (workshop_estimate_version_id IS NOT NULL)` and `(kind = 'CUSTOMER_PRIVACY_DECLARATION') = (privacy_template_version_id IS NOT NULL)`; `@@unique([tenant_id, id])`, `@@unique([tenant_id, connection_id, external_folder_id])`, `@@unique([tenant_id, client_request_key])`; **partial unique** "one open request" on `(tenant_id, workshop_estimate_version_id)` and on `(tenant_id, customer_id, legal_entity_id)` for privacy where `status IN (PREPARING, SENT, PARTIALLY_SIGNED)`; `@@index([tenant_id, workshop_estimate_version_id, created_at])`, `@@index([tenant_id, customer_id, kind, created_at])`, `@@index([tenant_id, connection_id, status, last_observed_at])`, `@@index([status, next_dispatch_at])` |
| `SignatureRequestEvent` | `id`, `tenant_id`, `signature_request_id`, `type`, `from_status?`, `to_status?`, `observation_key?`, `external_status?`, `external_version_id?`, `actor_user_id?`, `details` (JSON, no PII, schema-limited), `occurred_at` | append-only (no update/delete API); `@@unique([tenant_id, signature_request_id, observation_key])`; `@@index([tenant_id, signature_request_id, occurred_at])` |
| `PrivacyDeclarationTemplate` | tenant, `controller_legal_entity_id`, `customer_type`, `name` | unique per (tenant, controller, customer type) |
| `PrivacyDeclarationTemplateVersion` | template, `version_label`, `language`, `status`, `requires_resign`, `notice_text_version`, `consent_text_version`, `pdf_bucket/key/generation/sha256`, `field_manifest` (JSON, validated), `published_at?`, `published_by_user_id?`, `retired_at?` | one `PUBLISHED` per template (partial unique); immutable after publish except `status`/`retired_at` |
| `CustomerPrivacyNoticeReceipt` | as in the consent spec: tenant, controller, customer, `template_version_id`, `notice_text_version`, `notice_sha256`, `language`, `supplied_at`, `source` (`SIGNATURE` first; `MANUAL` later), `delivery_channel`, `supplied_by_member_id?`, `signature_request_id?`, `evidence` (JSON), `retain_until`, `legal_hold` | composite tenant FKs; append-only; `@@index([tenant_id, customer_id, controller_legal_entity_id, supplied_at])` |
| `WorkshopEstimateApproval` (+) | `signature_request_id String?` | FK to `SignatureRequest`, `onDelete: Restrict` |
| `CustomerConsent` (+) | `signature_request_id String?` | FK to `SignatureRequest`, `onDelete: Restrict`; `@@index([tenant_id, signature_request_id])` |

Multi-tenancy: every new model carries `tenant_id`, `@@unique([tenant_id, id])` and composite FKs, and is covered by the Prisma tenant extension (ADR-0013). No model is added to the `SystemPrismaService` allowlist. The sync looks up a folder only by `(tenant_id, connection_id, external_folder_id)` inside the tenant run; folder attributes (`acpTenant`) are informational and never used to choose a tenant.

### 10. UI/UX

All new buttons are registered actions (`RegistryActionButton` / `RegistryActionByIdButton`, ADR-0036; also in Strg+K). Disabled primary actions show a `DisabledReason` line (DE/EN, ≈ 60 characters). Legal and setup hints go into `InfoHint`, next to the heading. "Status aktualisieren" changes data (it can apply a signature) and is therefore a registered action, not `ui-state`.

**Workshop order → KVA card (`WorkshopEstimateCard`)**

- Section "Unterschrift (autosign)" for the latest sent version: badge `Vorbereitung` / `Zur Unterschrift gesendet` / `Teilweise unterschrieben` / `Unterschrieben` / `Abgelaufen` / `Zurückgezogen` / `Fehlgeschlagen`, with channel ("Tablet Annahme 1", "Link per E-Mail an m…@…"), sent time, last status check, signed time and signee.
- Actions: "Am Tablet unterschreiben" (tablet picker with `active` markers; default tablet of the site preselected), "Link per E-Mail senden", "Link anzeigen", "Erinnerung senden", "Neu senden", "Anfrage zurückziehen", "Status aktualisieren", "Unterschriebenes PDF" (download), "Nachweis" (evidence details: times, device, location, hashes).
- Disabled reasons, e.g. "Keine autosign-Verbindung für diese Firma", "KVA-PDF wird noch erstellt", "Kein Tablet aktiv", "Kunde hat keine E-Mail-Adresse", "Externe Links in autosign nicht eingerichtet".
- The send dialog (`EstimateSendDialog`) gets the channel "autosign (Tablet / Link)" next to the existing email link and counter options. The existing order-level `EstimateStateBadge` keeps working (an autosign approval is `APPROVED`); the approval line reads "Freigegeben – elektronisch unterschrieben (autosign), 18.12.2026 10:42".
- Late signature or integrity alert: warning banner on the card with the next step ("Unterschrift auf ersetzter Version eingegangen – aktuelle Version erneut senden oder Entscheidung erfassen").
- History: list of all requests of all versions (collapsed), so several versions and supplementary estimates per order stay traceable.

**Customer → consent tab (`CustomerConsentPanel`)**

- New card "Datenschutzerklärung" per controller: "Aktuell: Fassung 2026-11 unterschrieben am …" / "Neue Fassung offen" / "Noch nie unterschrieben" / "Anfrage offen seit …", with "DSGVO unterschreiben" (tablet / link) and "Nachweis-PDF".
- The consent matrix shows source "Unterschrift (autosign)" with a link to the evidence; the history lists receipts, grants and revocations in ledger order with template version and text.
- `InfoHint`: "Der Datenschutzhinweis informiert, er ist keine Einwilligung. Einwilligungen sind freiwillig und jederzeit widerrufbar."

**Settings → Integrationen → autosign** (new tab beside `webhooks` and `scanner`)

- Connections per legal entity: base URL, API user, key (write-only), enabled flows, default tablet per site, test result, last sync, paused state, failed-request list with "Erneut versuchen".
- Privacy templates: upload fillable PDF, field manifest editor with validation results, publish / retire, `requires_resign` switch.
- `InfoHint`s: AVV requirement (section 11), the separate API user, the recommended autosign expiry settings, and blocked external paths (setup guide link in `docs-site`).

### 11. Security, data protection and compliance

- **Tenant isolation:** connections, requests and evidence are tenant rows; folder lookups are tenant- and connection-scoped; connections are bound to one legal entity so one company's signatures never land in another company's installation or ledger.
- **No inbound surface:** polling only; nothing public to authenticate, replay or spoof.
- **Secrets:** API key and signing URLs envelope-encrypted with tenant- and row-bound AAD; never returned, logged or audited in clear; signing URLs erased at terminal states; key rotation by replacement, audited.
- **Transport:** HTTPS only, SSRF guard, no redirects. Network access to the installation's `/api` must be restricted to ACP (O1); `/swagger` and `/internal` stay blocked as autosign recommends.
- **PII minimisation:** folder ids and attributes carry no names; logs, Sentry and `SignatureRequestEvent.details` carry ids, status and error codes only, never `fileData`, form values, names or emails; autosign error `message` texts are not stored when they could echo payload data. Evidence JSON is stored in the PDF bucket (access-controlled like estimate PDFs), not in the database.
- **Processor relationship:** the dealer operates its autosign installation. If it uses AUTOSCAN's Public Endpoint or an AUTOSCAN-hosted installation, AUTOSCAN processes customer names, emails and documents: an AVV between the dealer and AUTOSCAN GmbH is **required** before the connection is enabled (same rule as ADR-0044 §2). The settings page shows this in an `InfoHint` and requires an "AVV liegt vor" confirmation (stored with user and time).
- **autosign's own emails:** with `EmailConfirmationMode` `UserSelection` / `AlwaysSend` autosign emails the signed document to the signer from the dealer's SMTP. That is the dealer's configuration and outside ACP's outbox; the setup guide recommends `UserSelection` and states that ACP does not suppress these mails.
- **Audit:** every staff action (create, remind, replace, withdraw, download of evidence, connection and template changes) and every automatic transition is audited via `AuditService` (hash-chained). Consent and receipt rows are themselves append-only evidence.
- **Demonstrability (Art 7(1)):** per consent event ACP can show the exact text (`text_snapshot`, template PDF hash), the version, the signed PDF (hash), the folder info at signing time (device, client time, time zone, location, signee) and the request history.
- **Erasure (Art 17):** evidence under proof-chain or estimate retention is restricted, not deleted, until `retain_until`; the existing restriction and tombstone rules apply. autosign keeps its own copy in the dealer's database; deleting it there is the dealer's process (setup guide), because the API offers no delete.

### 12. Consequences, risks and open questions

#### Consequences

- **Positive.**
  - One signature layer for both flows and for future providers or documents (vehicle sale contracts, handover protocols).
  - KVA approval via autosign reuses the existing approval evidence, retention and decided event; nothing downstream changes.
  - Granular, customer-chosen consents with exact text, signed proof and append-only history; first implementation of privacy-notice receipts.
  - No public inbound endpoint.
- **Negative.**
  - Status is up to ~2 minutes behind (polling), plus up to an hour for folders missed by the pending queue.
  - ACP cannot void a folder in autosign; a cancelled request can still be signed there until autosign expires it. ACP handles it as a late signature.
  - Two documents (KVA and DSE) mean two tablet sessions, because autosign cannot combine a form with other documents.
  - Workshops must provide fillable PDFs for the privacy declaration; ACP cannot generate AcroForm fields from its HTML pipeline.
  - A new outbound integration with per-tenant network setup at each dealer.
- **Neutral.**
  - Supplementary estimates stay revisions of the one estimate per order (current model). If product later allows several estimates per order, the signature layer is unaffected because it references versions.

#### Known autosign limits (from the docs)

- No webhooks; no decline status; no void/cancel; no per-folder expiry (installation-wide, default 12 h); no documented pagination, rate limits or idempotency keys; error codes are listed (P3) but without the conditions that trigger them; no SMS; no embedded signing; no documented signature placement or audit certificate; 10 MB per folder by default; API `/api` recommended to be blocked from outside; not multi-tenant.

#### Risks

| Risk | Mitigation |
| --- | --- |
| Installation-wide expiry of 12 h breaks 14-day remote KVA links | Setup guide: `SignatureFolderExpirationMinutes` = 20160 (14 days) for remote, `SignatureFolderExpirationForClientsMinutes` = 60 for tablets; ACP shows `EXPIRED` and offers "Neu senden" |
| Another system on the same installation (e.g. incadea during coexistence) processes or acknowledges ACP folders | Separate API user (acknowledgements are per user); ACP folders carry `documentType ACP_*`; coexistence tested before go-live (O12) |
| Duplicate folder versions on retries | Check-before-retry (section 3.3); one folder per request |
| A late-applied declaration overrides a newer choice | Fields with a newer recorded ledger event are not applied (section 6.4) |
| Customer device clock on link channels | Validity uses the server observation time (section 5.3) |
| Large pending lists without pagination | Cap per run, backlog metric, acknowledgement shrinks the list (O6) |
| Tablet clock (`clientTime`) wrong | Clamped to `[sent_at, signed_observed_at]` and flagged |
| autosign refuses uploaded forms with editable fields (`1003`) | Verify on the demo in slice 0; fallback via `fileTemplateId` with hash and field-set check (section 6.1) |
| API drift (autosign versions 4.x) | Pin the minimum autosign version (≥ 4.26.0 assumed, O12), contract tests from the published OpenAPI objects, connection test reads `GET /api/clients` |

#### Open questions

**For AUTOSCAN (technical):**

- **O1 (blocker for go-live, not for development).** How should a cloud system reach `/api` of a dealer installation when the checklist says to block `/api` externally? Does the Public Endpoint (`cloud.autosign.app` tunnel) expose `/api` with API-user auth, or only signing pages? Is an IP allowlist (ACP static egress via Cloud NAT) the supported way? Is an AUTOSCAN-hosted installation available for dealers without a DMS component (ACP-only, `App` component only), and under which licence? *Partly answered:* `demo.autosign.app` shows that an AUTOSCAN-operated installation can expose `/api` over HTTPS with Basic/Bearer authentication; whether dealer installations may do the same is still open.
- **O2.** *Partly answered:* the demo installation `https://demo.autosign.app` serves the same API and OpenAPI document. Open: an API user for ACP on it, whether ACP may use it for automated contract and e2e tests (call volume, data retention on a shared demo), and whether it runs the version ACP targets (O12).
- **O3.** Is there (or will there be) a way to void/cancel a folder? What does a repeated `PUT` with an identical payload do (new version? status reset?), and can an older version's signing link still be signed after an update? Which operations return `3000 SignatureFolderAlreadySigned`? The error name suggests that a signed folder cannot be changed, but the data-privacy guide describes a DSE re-sent from incadea as a new version of the already signed folder.
- **O4.** Can expiry be set per folder (e.g. KVA `valid_until`)?
- **O5.** What exactly is the signed document: an appended signature page, an embedded image, a cryptographic seal (PAdES)? Is there an audit trail or certificate beyond `signingDetails`? Content type of the download?
- **O6.** Does `signature-folder-infos?acknowledgement-pending=true` return only signed/expired folders awaiting acknowledgement, or also pending ones? Pagination or size limits? Rate limits and request size limits (base64 JSON body)?
- **O7.** Acknowledgement semantics: is it idempotent; can `Ignored`/`Error` be overwritten later; the truncated sentence for `Ignored` ("Has the same effect as …")? In which states is `3004 InvalidStateForAcknowledgement` returned (e.g. acknowledging a `Pending` folder)?
- **O8.** Several folders pushed to one tablet in a row: queued, or does the second replace the first? Is there any mechanism to chain the DSE after the KVA on the tablet? (`NextForm` only offers to fill the same form again.)
- **O9.** Which signature level does autosign claim (simple / advanced electronic signature, eIDAS)?
- **O10.** Field types returned in `signedDocument.formFields`: checkbox values (`"true"`/`"false"` or export values?), radio groups, are hidden and read-only fields returned unchanged? When exactly is `1003 NonReadonlyFormFieldsNotAllowed` returned: for any `fileData` PDF with editable fields, or only for `formFields` entries without `readonly`? Are editable fields allowed in `fileTemplateId` templates (section 6.1 fallback)?
- **O12.** Minimum autosign version for the fields ACP uses (`signatoryParties` 4.0.0, `attributes` 4.1.0, limits 4.19.0, `O_Signee*` 4.26.0); can ACP coexist on an installation that also serves incadea?
- **O19.** Which format does `1004 InvalidId` enforce for the folder id (length, characters, UUID only)? ACP's default is a canonical lower-case UUID (section 3.1).
- **O20.** Do 400 and 404 responses carry `ErrorDetails` (the OpenAPI document declares it for 500 only)? What does a 404 on `PUT /api/signature-folders/{id}` mean?

**For product owner and legal:**

- **O11.** Does a required "Datenschutzhinweis erhalten" checkbox add proof value, or is the signature on the notice enough? (Engineering default: no checkbox; the signature confirms receipt. The manifest supports an optional `NOTICE` checkbox, section 6.1.)
- **O13.** Is an unticked checkbox on a newer signed declaration a revocation of an existing grant (engineering default: yes, unless a newer choice was recorded after the request was sent, section 6.4)?
- **O14.** Do existing consents stay valid after a new declaration version, or must a version be able to invalidate them?
- **O15.** Is an autosign signature sufficient as the B2C order ("zahlungspflichtig beauftragen") for KVA, and does the remote link variant trigger FAGG distance-contract duties as in ADR-0025 §7?
- **O16.** Link email sender: ACP outbox (engineering default) or autosign `email-pushes` with the dealer's SMTP?
- **O17.** Retention of privacy evidence beyond the consent proof chain (e.g. notice receipts without any consent)?
- **O18.** Should several concurrent estimates per workshop order be supported (today one estimate with versions)?
- **O21.** Is the conservative rule "a choice recorded after `sent_at` is never overridden by the declaration" acceptable, or should a grant signed after an unsubscribe win when the signing time is trustworthy (tablet channel)?
- **O22.** Is it acceptable that a remote-link KVA signature polled after `valid_until` counts as late (section 5.3), or should the remote link expire earlier than the version?

Slice 0 progress and the prepared asks are tracked in [autosign-slice-0-prerequisites](../05-Runbooks/autosign-slice-0-prerequisites.md) (AUT-2725). No AUTOSCAN, PO or legal answer is recorded yet.

**Slice 0b (AUT-2737), verification on the demo installation:** the manual script `apps/core-api/scripts/autosign-demo-verify.ts` (not in CI; runbook section 6 of the slice 0 tracker) checks O19, `1003`/O10, the tablet push, O20, O6, O7 and O3 through the `AutosignAdapter`. **No result is recorded here yet:** it needs the QA API user from AUT-2725, which did not exist when the script was written. Until a run is entered, every assumption above stays marked as an assumption, and the **Upload vs. `fileTemplateId` decision is open**: the design keeps uploaded forms (section 6.1) with `fileTemplateId` as the documented fallback. After the run, update P3/P7 and O3, O6, O7, O10, O19, O20, remove the assumption marks that are confirmed, record the decision in section 6.1 and comment it on AUT-2732 and AUT-2734.

### 13. Implementation plan (vertical slices)

Every slice ships behind a per-tenant flag (`autosign_estimates_enabled`, `autosign_privacy_enabled`) and the connection's `enabled_kinds`. Migrations are expand-only (ADR-0025 §11). OpenAPI and web types are regenerated per slice.

| Slice | Content | Done when |
| --- | --- | --- |
| **0 Prerequisites** | Answers to O1–O3, O6, O10, O12, O19, O20 from AUTOSCAN; API user for `demo.autosign.app` (O2); on the demo: verify `1003` with an uploaded consent form and `1004` with ACP's folder id format, and record the results in this ADR; AVV template; egress decision (static IP or hosted installation); extract `secret-envelope.ts` from the webhook module | The demo installation (or another test installation) is reachable from ACP QA with a dedicated API user; the `1003` and `1004` results decide between uploaded forms and the `fileTemplateId` fallback |
| **1 Signature core & autosign adapter** | `AutosignConnection`, `SignatureRequest`, `SignatureRequestEvent`, enums; `SignatureProviderPort`, `AutosignAdapter` with typed contract DTOs generated from the published OpenAPI objects, outbound target policy extracted from the webhook module and reused, timeouts, error mapping; settings UI (connection, key, test, tablets, AVV confirmation); `signature-dispatch` Cloud Task; `autosign-signature-sync` cron skeleton (acknowledges non-ACP folders `Ignored`, processes observations idempotently); audit; permissions `settings.integrations.autosign.manage` | Contract tests (fixtures from the docs' schemas) and an adapter e2e against the test installation pass; a dummy request can be pushed to a tablet and observed as `SIGNED` |
| **2 KVA signature & order status** | `EstimateSignatureHandler`; enum values `AUTOSIGN`; `signature_request_id` on `WorkshopEstimateApproval`; dispatch waits for the archived PDF; `signature` option on the send route and `sent_channel = AUTOSIGN`; `recordSignatureDecisionInTx` incl. `EXPIRED → APPROVED` for signatures in time; cancellation hooks in send/decide and expiry via the reconcile job; late signatures; signed PDF + evidence storage with estimate retention; `ESTIMATE_SIGNATURE_LINK` template; KVA card section, send dialog channel, actions, history; permission `workshop.estimate.signature.request`; `signature_request.status_changed.v1` and realtime | E2E: tablet sign → version `APPROVED`, `decided.v1` emitted, PDF downloadable; revision while open → old request `CANCELLED`, late signature not applied; link email path with contact guard |
| **3 DSGVO flow & customer write-back** | `PrivacyDeclarationTemplate(Version)` with upload, `pdfjs-dist` validation and publish; `CustomerPrivacyNoticeReceipt`; `CustomerConsentSource.SIGNATURE`, `signature_request_id` on `CustomerConsent`; `PrivacyDeclarationSignatureHandler` (receipt, grants, revocations, retention stamping); customer card, history, "Neue Fassung offen"; intake / KVA hint with second tablet push; `PRIVACY_DECLARATION_SIGNATURE_LINK`; `customer_privacy_declaration.signed.v1`; permission `customer.privacy.signature.request` | E2E: ticked/unticked fields produce the exact ledger events with text snapshot and evidence; control-field mismatch raises an integrity alert; revocation via existing panel keeps history; new version shows "Neue Fassung offen" |
| **4 Hardening, reconciliation & monitoring** | `autosign-signature-reconcile` job, evidence retry, version integrity checks; connection pause/resume and staff alerts; dead-letter list and retry; metrics and Sentry alerts; throttling of refresh/remind; retention purge for signature evidence; runbook (`05-Runbooks/autosign-integration.md`) and `docs-site` setup page (API user, expiry settings, blocked paths, AVV, tablets); load test with 50+ pending folders | Chaos tests (timeouts after `PUT`, ack failure after commit, duplicate polls) leave no duplicate approvals or consent events; alerts fire in QA |

## Alternatives Considered

| Option | Pros | Cons |
| --- | --- | --- |
| Separate KVA and DSGVO integrations without a common layer | Less abstraction at first | Duplicates connection, polling, acknowledgement, evidence, retries and UI states; a second provider means a third copy |
| Webhook-first sync | Near-real-time | autosign documents no webhooks; would add a public endpoint without a provider to call it |
| Polling single folders only (`signature-folder-info/{id}` for every open request) | Simple | Load grows with open requests; ignores the documented acknowledgement contract; still used as reconciliation |
| One autosign folder per estimate, a new folder version per KVA revision | Mirrors incadea's DSE pattern; old version replaced in autosign | `signingDetails` does not name the signed version, so a race between signing and update makes the evidence ambiguous; behaviour of older links undocumented (O3) |
| Only keep a reference to the folder in autosign | No storage | Proof depends on an on-premises database without documented retention and with blocked internal pages; fails Art 7(1) and estimate retention once a dealer leaves autosign |
| autosign `fileTemplateId` templates for the DSE | No PDF upload in ACP | Template text and versions live in AUTOSCAN's portal outside ACP's control; ACP cannot prove the exact text per signature |
| Advisor selects consent scope before sending, static PDF | No form fields needed | Customer does not choose; granularity and freedom of choice hard to prove; risk of pre-selection |
| autosign `email-pushes` for remote links | No ACP mail template; works without ACP mail provider | Bypasses ACP's contact guard, suppression and outbox audit; dealer SMTP and autosign template branding; kept as fallback (O16) |
| Store autosign credentials in Google Secret Manager (`*_secret_ref`, like catalog providers) | Central secret store | Needs an Infra action per tenant; tenants cannot self-serve; envelope encryption already exists for tenant-entered secrets (ADR-0042) |

## References

- autosign documentation (read 2026-12-18): `https://docs.autosign.app/` — `api/autosign-api`, `api/create-or-update-signature-folder`, `api/create-or-update-signature-folder-for-client`, `api/get` (clients), `api/get-signature-folder-info`, `api/get-signature-folder-infos`, `api/acknowledge-signature-folder`, `api/download-signed-document`, `api/download-signed-document-for-version`, `api/push-signature-folder-via-email`, `configuration/authentication`, `configuration/application-settings`, `configuration/external-signing`, `configuration/template-tokens`, `configuration/installation-settings`, `guides/pdf-form-fields`, `guides/data-privacy`, `guides/contact-from-template`, `guides/documents-by-system`, `guides/deep-links`, `guides/feature-setup`, `guides/installation-checklist`, `guides/update-service`, `reference/…/ApiUsersConfiguration/*`, `reference/…/ApplicationConfiguration/*`
- autosign demo installation (read 2026-12-18, no credentials): `https://demo.autosign.app/swagger/v1/swagger.json` (OpenAPI 3.0.1, `autosign API` v1, incl. `ApplicationErrorCode`)
- [ADR-0025](2026-10-02-customer-communication-and-approvals.md) — estimates, approvals, outbox
- [Customer consent and contact preferences](../02-Feature-Specs/Platform/customer-consent-and-contact-preferences.md) — consent ledger, privacy-notice receipt
- [ADR-0007](2026-04-12-async-pdf-pipeline.md), [ADR-0010](2026-04-12-openapi-contract-first.md), [ADR-0011](2026-04-12-atomic-status-transition-guards.md), [ADR-0013](2026-04-15-row-level-multi-tenancy.md), [ADR-0015](2026-05-26-audit-tracing-and-operational-logging.md), [ADR-0033](2026-10-28-web-push-for-staff.md), [ADR-0036](2026-11-02-frontend-interaction-rules.md), [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md), [ADR-0044](2026-12-05-autoscan-scanner-integration.md), [ADR-0045](2026-12-13-pure-date-values.md), [ADR-0048 (audit hash chain)](2026-12-14-audit-log-append-only-hash-chain.md)
- Code: `apps/core-api/src/workshop/workshop-estimate-send.transaction.ts`, `workshop-estimate-approval.service.ts`, `workshop-estimate-version-expiry.ts`, `src/customer-consent/customer-consent.service.ts`, `customer-consent-retention.helpers.ts`, `src/public-api/webhooks/webhook-secret-envelope.ts`, `src/common/pdf/pdf-storage.ts`, `src/scheduler/core-api-cron-job-names.ts`, `src/domain-event-store/domain-event.constants.ts`; `apps/core-web/src/components/workshop/WorkshopEstimateCard.tsx`, `src/pages/customers/CustomerConsentPanel.tsx`
- Runbooks: `docs/internal/05-Runbooks/core-api-http-cron.md`, `system-prisma-allowlist.md`

---

## Linear Tracking

| Field | Value |
| --- | --- |
| Project | <!-- Linear project URL --> |
| Milestone | 0 — ADR |
| Issues | <!-- to be cut per slice after PO acceptance --> |
