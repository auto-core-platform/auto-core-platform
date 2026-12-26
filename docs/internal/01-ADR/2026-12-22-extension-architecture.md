---
title: "ADR-0053: Extension Architecture"
date: "2026-12-22"
status: accepted
deciders: "Product Owner, Engineering Team"
linear-project: ""
linear-milestone: ""
tags: [adr, platform, multi-tenancy, extensions]
---

# ADR-0053: Extension Architecture

## Status

**Accepted** — 2026-12-26 (Product Owner); proposed on 2026-12-22 and revised after an independent review against the code. Supersedes no ADR. It sets boundaries for future features. It grants no API scope, enables no integration and changes no existing tenant behaviour by itself.

Changed in the revision: brand interfaces are connectors that partners can build against a contract of ACP, adapters inside ACP are limited to law, money and the core process, webhook audiences are described as built, custom fields need no draft and publish cycle, and printed fields never reach a warranty, goodwill or internal payer or a later owner. A leasing or fleet company that pays for the customer does receive them.

## Context

One workshop wants a fleet reference on a repair order and its invoice. Another requires manager approval above a spending limit. A third wants its ERP to receive updates for orders created in ACP. A fourth needs the ordering interface of its vehicle brand. Each must be able to change its own setup without deploying ACP or changing another tenant's experience.

These requests have different failure modes. A missing reference can block a transition, a stale approval can authorize the wrong amount, and an unavailable ERP can hold up every workshop if called inside the posting transaction. ACP needs explicit ownership of each decision.

## Decision

Keep one modular monolith, one release line and five ways to extend it. ACP owns the code executing in its API process and browser origin. Tenants with no active extensions keep the standard product.

| Mechanism | Who controls it | Boundary |
|---|---|---|
| Configuration | Authorized tenant administrators | Choose existing product settings, permissions and feature activation within entitlements. |
| Declarative extensions | Authorized tenant administrators | Supply typed metadata and parameters for ACP-defined fields, validations, approvals and UI slots. ACP interprets them. |
| External apps | Customer or partner developers | Operate a separate service, subscribe to permitted events and call scoped public APIs. Installation and consent belong to each tenant. |
| Connectors | Partners or ACP build, tenant administrators choose and configure | An implementation of a contract that ACP defines, for example for parts orders. Selected per brand, supplier and site. Partner connectors run outside ACP as external apps. |
| ACP adapters | ACP engineering builds, tenant administrators configure | An ACP-maintained implementation inside ACP, only where law, money or the core process requires it, such as cash register signatures, accounting formats or bank files. |

### 1. Keep business invariants in the domain

The owning service always enforces tenant, site, role, employee and state checks, concurrency, ledger consistency, tax, pricing, numbering, fiscal locks and audit history. Extensions may add restrictions. They cannot grant authority or bypass a required approval. Apply this boundary to UI, API, imports and agent actions alike.

The payer's order number and approval are domain fields (AUT-4588). They are printed, frozen and passed to the e-invoice. Do not rebuild them as custom fields. Use a custom field for a reference that ACP does not know, such as an internal fleet number.

An internal fleet number or an informational claim number can be a custom field. Cost centres belong to [ADR-0052](2026-12-21-controlling-dimensions.md). A deductible that changes the payer split belongs to invoicing. If a field starts determining a price, posting, stock movement or financial obligation, introduce a domain model and migrate explicitly before using it for that purpose.

No customer branches, tenant-ID conditionals, direct app access to Prisma or database credentials, dynamic JS/TS modules, uploaded scripts or arbitrary expressions. Do not introduce a general form designer, process graph or automation language.

### 2. Scope and lifecycle

Resolve tenant and authorized site from authenticated context following [ADR-0013](2026-04-15-row-level-multi-tenancy.md) and [ADR-0022](2026-08-31-site-operational-scope.md). Scope reads, writes, nested relations, background jobs and cache keys accordingly. A definition or installation ID alone never conveys access.

Definitions start tenant-wide. Customer and vehicle identity remain tenant-wide. Workshop order values inherit the order's persisted site and its access checks. A site switch cannot transfer ownership. Future site activation may narrow visibility or tighten an approved threshold within tenant limits. A site cannot weaken a mandatory policy. Hiding a control is never authorization.

Custom field definitions carry a version number that increases with every change of content. Reordering does not count. A change takes effect when it is saved, and a save based on an older version is rejected. The audit log records actor, time, before and after of a definition. It never stores the values of custom fields on records. This already holds for customers and vehicles, and applies to workshop orders from phase 1 on. The type and key of a definition never change. A different type is a new field. Documents freeze everything they need, so no document depends on an old definition.

Policies that authorize money (phase 3) and app installations (phase 4) need immutable revisions. Their specifications define them, including compatibility checks and rollback. Disabling an app stops new work and revokes its grants. Removing an integration must not delete business records or silently clear pending approvals.

### 3. Custom fields and document integrity

- Start with `Customer`, `Vehicle` and `WorkshopOrder`. Store definitions in `custom_field_definitions`, unique per `(tenant_id, entity, key)`. Keep stable keys, labels, type, constraints, display order and explicit print eligibility. Never recycle keys.
- System state never shares a namespace with tenant fields. One central list of reserved keys is rejected when a definition is created. New system flags get their own column.
- Store values in the owning row's JSONB `custom_fields`. Document `Record<string, string | number | boolean | null>` in [OpenAPI](2026-04-12-openapi-contract-first.md). Validate allowed keys, types, bounds, nullability and write rights server-side against the current definition. Merge supplied keys and preserve omissions. Reject unknown and archived keys. Archive used fields and retain authorized reads and exports subject to retention rules.
- Render with ACP controls in a fixed additional-fields section, ordered by metadata. Validate required values at the specified business transition so incomplete drafts remain editable. Filtering requires explicit field eligibility and an index suited to the query. Use GIN for supported containment queries where justified.
- At the committing transaction in [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), copy only approved printable fields into the immutable invoice snapshot, including source, key, type, label resolved in the invoice document language (independent of the issuing user's UI), value, order and presentation needed for reproduction. A missing translation falls back to the other label and never stops an invoice. For selections, freeze both the stored option value and its label. Reprints read only that snapshot. Credit notes copy the original frozen header and applicable credited source fields unchanged. Never backfill from live records. Print customer, order and vehicle fields only on invoices whose cost bearer is the customer, never on warranty, goodwill or internal documents. When the owner of a vehicle changes, clear its printable fields in the same transaction, so that the reference of one owner never reaches the next. Switching on printing for a vehicle field with stored values needs an explicit decision to keep or clear them. Structured formats such as ZUGFeRD require a separate explicit mapping to a permitted element. PDF visibility alone grants no mapping.

Phase 1 covers invoices with one source. The snapshot stores printable fields as a list of blocks with source type and source ID. [Collective workshop invoices](2026-10-19-collective-workshop-invoice-sources.md), which are specified and not yet built, can add one block per order without a format change. They print the customer's fields once in the header and never merge fields across orders by key.

### 4. Separate local decisions from external effects

**Before a transition**, ACP evaluates a bounded catalogue of deterministic policies using local authoritative data. No network calls, arbitrary code or external callbacks while locks are held. Required fields are checked at two points only: when the invoice draft is created and when the invoice is issued. A custom field never stops a mechanic from finishing a task. OWNER or ADMIN may continue with a reason, which is audited. Legal, fiscal and domain checks have no such override.

An approval policy names one domain action, one amount and the approving role. The requester cannot approve their own request. If the tenant has only one authorized person, that exception is recorded. Approvals stay in the owning module. There is no generic approval engine. For a manager threshold, record the policy revision, decision inputs, approver and outcome. Recheck authority, current inputs and effective policy atomically at execution. If material inputs or the revision change, re-evaluate and require a fresh approval where applicable. A pending request never becomes an approval through configuration changes. If a mandatory check cannot run, block the transition with an actionable reason.

**After a transition**, write a durable domain event in the same transaction as the business change (transactional outbox). Rollback leaves no deliverable event. Dispatch after commit outside the request transaction. A failing receiver cannot undo a completed order. CRM messages, PDF forwarding and the integration of a customer's own ERP belong in external apps or automation services.

Reuse [ADR-0026](2026-10-09-public-api-keys.md) and the delivery rules of the proposed [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md): tenant flag, signing, retry, dead letter, replay and human approval. There are two audiences:

- A **tenant endpoint** is created by an OWNER or ADMIN for the tenant's own systems. It receives the subscribed event types for all orders of the tenant, including orders created in ACP. This is how delivery works today.
- A **partner endpoint** belongs to an app installation or API key and receives only the events that its scopes and site allowlist permit. ADR-0042 describes this link, but it is not built. Do not offer partner endpoints before the link, revocation together with the key and filtering by scope and site exist.

An endpoint never receives a new event type without a decision by the tenant. Today an endpoint without a selection, or with a wildcard, also receives future types. Before a new event type ships, store the concrete types for new and existing endpoints.

An operational system receives an event and then reads the record through the public API. Accounting data leaves ACP through the export under [ADR-0058](2026-12-25-bookkeeping-outside-acp.md), never through webhooks.

Version public payloads and APIs independently of internal models. Keep existing event names and envelope semantics stable. Breaking changes require an explicit successor, migration window and retirement notice. Minimize payloads, exclude custom fields by default and recheck grants at delivery. Consumers deduplicate by event ID, tolerate out-of-order delivery and use idempotency keys for commands. Bound per-tenant delivery concurrency and request rates. Show authorized administrators endpoint health, last attempt, failure reason and audited replay controls without logging secrets or raw sensitive payloads.

### 5. Connectors for brands, and ACP adapters

ACP will not maintain an interface for every vehicle brand. It owns the process and one contract per process. Partners build and run the connector of a brand.

- **One contract per process, not per brand.** A contract names the events, the data to read, the answers to write, the states and the errors. Differences between brands stay in the connector. ACP code contains no brand names.
- **ACP stays the owner** of order, stock, price and claim. A connector delivers answers. The domain service validates them like any other input. Where an answer changes money or stock, a person confirms it. Facts without such an effect, such as the order number of the manufacturer, a confirmed quantity or a date, are recorded without approval. This differs from [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md), which requires approval for every public write and knows neither keys limited to a site nor other write scopes. ADR-0042 is amended before the first connector route is built.
- **The connector runs outside ACP** and never inside a database transaction. If it is down, ACP keeps working, shows the open transfer and offers the manual way. For parts orders this is the order file per brand (AUT-4579).
- **Rights are limited** to the process, brands, suppliers and sites that the tenant grants. The key of a connector belongs to this connector only. A connector reads changes by asking for them. Webhooks are an optional addition and then follow the rules for partner endpoints in section 4. Data about the tenant's customers is not part of a contract unless the process needs it.
- **Credentials of the manufacturer** stay with the connector. ACP supplies the dealer codes of the [site brands specification](../02-Feature-Specs/Platform/site-brands.md). These codes are specified but not yet built.
- **One active connector** per process, supplier, brand and site. Changing or switching it off never loses an open transfer.

ACP maintains the contract, a test environment and one reference connector for a fictional brand, which also serves as the automatic test of the contract. ACP builds the connector of a real brand itself only if no partner exists and a dealer cannot work without it. It then uses the same contract. The first contract is for [parts orders](../02-Feature-Specs/Platform/connector-parts-orders.md). Its connector routes are built when a dealer's brand and partner are known. The parts that staff need anyway are built earlier. The [interface register](../02-Feature-Specs/Platform/interface-register.md) lists what a dealer needs.

ACP adapters inside ACP are registered under a stable code and activated by configuration, never by a tenant ID conditional in domain code. Credentials are encrypted per tenant. Adapters that must answer inside a business step, such as the cash register signature under [ADR-0057](2026-12-24-german-cash-register.md), follow their own ADR for timing and failure handling.

### 6. Private apps and UI slots

An installation pins an app identity, publisher, version, compatible API versions, requested scopes, event subscriptions and declared UI contributions. Require explicit tenant consent and renewed consent for broader grants. Effective access is bounded by the principal, site, scopes and current domain permissions. Partner distribution shares the package only. Credentials, state and subscriptions remain separate per installation.

For site-owned operations, persist an explicit site allowlist per installation. A background service principal has no employee's active site. Intersect the installation list with active tenant sites, principal rights and event or command grants at execution and delivery. Missing grants authorize no sites. Newly created sites require explicit consent. This restriction applies to app installations and leaves existing key contracts unchanged. Use scoped service principals for phase 2. Revisit delegated OAuth only for interactive actions on behalf of a user.

ACP renders approved descriptors for fields, badges, hints, tabs and actions. Use localized German and English labels. All record actions use the Action Registry, Cmd+K, identical role checks and confirmations under [ADR-0036](2026-11-02-frontend-interaction-rules.md). Reject executable markup and foreign bundles. A complex external view would require separate approval for a sandboxed cross-origin iframe with a minimal, validated message protocol and no host credentials. MCP exposure requires separate tool authorization.

## Delivery sequence

1. **[Custom fields and print snapshots](../02-Feature-Specs/Platform/custom-fields.md).** Add workshop orders, printing on invoices and credit notes, and immutable reprints to the existing customer and vehicle fields.
2. **Domain events and webhooks.** Add events for a created workshop order and an issued invoice, document lines in the read API and a filter for changed records. Add further events when a named integration needs them.
3. **Validation and approval policies.** Start with required fields at the two invoice checkpoints and amount-based approval. Keep the decision in the owning service.
4. **Private apps and declarative slots.** Start when a real partner exists. Support tenant installations, consent, version compatibility and revocation. Defer public distribution until demand justifies operating it.

Connectors need their own routes and a key limited to the connector, not phase 4. ACP adapters are independent of this sequence.

## Acceptance cases

| When | Then |
|---|---|
| Tenant A activates a field and tenant B uses the same key | B sees only its own definition and values. A foreign definition ID is rejected. |
| An operator switches away from an order's authorized site | Neither direct lookup nor export exposes its field values. |
| An administrator renames or archives a printed field and edits the source value | The issued invoice reproduces its original label and value. |
| A vehicle with a printable fleet number gets a new owner | The number is cleared and never appears on an invoice of the new owner. |
| The manufacturer pays a warranty invoice | No custom field is printed. |
| An administrator creates a field with the key of a system flag | ACP rejects it. |
| An approved order amount changes before execution | The old approval cannot authorize the changed amount. |
| An order transaction rolls back or a receiver times out after commit | Rollback emits nothing. A timeout leaves the committed order intact and retries use the same event ID. |
| The connector of a brand is down | The order stays in ACP with an open transfer, staff can use the manual way, and nothing is ordered twice after the connector returns. |
| An app loses access with a delivery queued | Delivery stops and subsequent commands cannot use the revoked grant. |
| A manifest requests script execution or an unauthorized action | ACP rejects the contribution. Neither the page nor Cmd+K exposes the action. |

## Consequences

### Positive

Tenants can configure supported variations independently. ACP can upgrade internal services without distributing customer code. A partner outage affects delivery rather than the posting transaction.

### Negative

ACP must maintain contracts, a few adapters, compatibility tests, operational tooling and explicit migrations. A wrong field label is visible until it is corrected, because there is no preview before saving. External integrations are eventually consistent. New synchronous business decisions require ACP engineering work.

### Neutral

Feature specifications own concrete permissions, limits, contracts and regression tests for each phase. A commercial tier does not confer data access.

## Alternatives Considered

| Option | Pros | Cons |
|---|---|---|
| Customer forks | Full freedom | Separate upgrades and divergent fixes |
| In-process plugins or remote validation hooks | Arbitrary synchronous logic | Shared runtime failures or unbounded lock duration |
| Visual form and workflow builders | Broad self-service | Unbounded interaction combinations and a second process runtime |
| Draft, publish and restore for custom fields | Preview and rollback | Locks, revision tables and a second state for every field, although issued documents are already frozen. Can be added later with the current definition as revision 1 |
| ACP builds every brand interface | One provider for the dealer | Contracts, test access and changes of every manufacturer exceed what ACP can maintain |
| Separate service per ACP module | Independent deployment | Distributed transaction and operational costs without solving tenant authorization |

## Open decisions

Before phase 1 ships, check the limits for printed fields against German and English PDFs. Before adding integrations, review each event's audience and payload. Before interactive delegation, define consent, revocation and attribution for actions performed on behalf of a user.

## References

See the linked ADRs above and the [extension deferrals](../.architecture/deferrals.md#extension-architecture-adr-0053).

## Linear Tracking

| Field | Value |
|---|---|
| Project | Unassigned |
| Milestone | Unassigned |
| Phase 1 | [AUT-4279](https://linear.app/auto-core-platform/issue/AUT-4279) |
