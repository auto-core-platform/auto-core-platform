---
title: "ADR-0053: Extension Architecture"
date: "2026-12-22"
status: proposed
deciders: "Product Owner, Engineering Team"
linear-project: ""
linear-milestone: ""
tags: [adr, platform, multi-tenancy, extensions]
---

# ADR-0053: Extension Architecture

## Status

**Proposed** — 2026-12-22. Supersedes no ADR. This proposal sets boundaries for future features. It grants no API scope, enables no integration and changes no existing tenant behaviour.

## Context

One workshop wants a fleet reference on a repair order and its invoice. Another requires manager approval above a spending limit. A third wants its ERP to receive updates even for orders created in ACP. That broader audience requires a new grant before it can ship. Each must be able to change its own setup without deploying ACP or changing another tenant's experience.

These requests have different failure modes. A missing reference can block a transition, a stale approval can authorize the wrong amount, and an unavailable ERP can hold up every workshop if called inside the posting transaction. ACP needs explicit ownership of each decision.

## Decision

Keep one modular monolith, one release line and three ways to extend it. ACP owns the code executing in its API process and browser origin. Tenants with no active extensions keep the standard product.

| Mechanism | Who controls it | Boundary |
|---|---|---|
| Configuration | Authorized tenant administrators | Choose existing product settings, permissions and feature activation within entitlements. |
| Declarative extensions | Authorized tenant administrators | Supply typed metadata and parameters for ACP-defined fields, validations, approvals and UI slots. ACP interprets them. |
| External apps | Customer or partner developers | Operate a separate service, subscribe to permitted events and call scoped public APIs. Installation and consent belong to each tenant. |

### 1. Keep business invariants in the domain

The owning service always enforces tenant, site, role, employee and state checks, concurrency, ledger consistency, tax, pricing, numbering, fiscal locks and audit history. Extensions may add restrictions. They cannot grant authority or bypass a required approval. Apply this boundary to UI, API, imports and agent actions alike.

A fleet reference or an informational claim number can be a custom field. Cost centres belong to [ADR-0052](2026-12-21-controlling-dimensions.md). A deductible that changes the payer split belongs to invoicing. If a field starts determining a price, posting, stock movement or financial obligation, introduce a domain model and migrate explicitly before using it for that purpose.

No customer branches, tenant-ID conditionals, direct app access to Prisma or database credentials, dynamic JS/TS modules, uploaded scripts or arbitrary expressions. Do not introduce a general form designer, process graph or automation language.

### 2. Scope and lifecycle

Resolve tenant and authorized site from authenticated context following [ADR-0013](2026-04-15-row-level-multi-tenancy.md) and [ADR-0022](2026-08-31-site-operational-scope.md). Scope reads, writes, nested relations, background jobs and cache keys accordingly. A definition or installation ID alone never conveys access.

Definitions start tenant-wide. Customer and vehicle identity remain tenant-wide. Workshop order values inherit the order's persisted site and its access checks. A site switch cannot transfer ownership. Future site activation may narrow visibility or tighten an approved threshold within tenant limits. A site cannot weaken a mandatory policy. Hiding a control is never authorization.

Publish immutable revisions. Drafts have no runtime effect. Validate compatibility and permissions before activation. Record actor, time, scope and revision for publication, activation, replacement, disablement and archival. Roll back by activating a compatible revision after validation. Preserve referenced revisions and history. Disabling an app stops new work and revokes its grants. Removing an integration must not delete business records or silently clear pending approvals.

### 3. Custom fields and document integrity

- Start with `Customer`, `Vehicle` and `WorkshopOrder`. Store definitions in `custom_field_definitions` with a tenant-safe key `(tenant_id, id)` and unique `(tenant_id, entity_type, field_key)`. Keep stable keys, localized labels, type, constraints, display order and explicit print eligibility. Never recycle keys. Once values exist, type changes require a new key and an explicit migration.
- Store values in the owning row's JSONB `custom_fields`. Document `Record<string, string | number | boolean | null>` in [OpenAPI](2026-04-12-openapi-contract-first.md). Validate allowed keys, types, bounds, nullability and write rights server-side against the active revision. Merge supplied keys and preserve omissions. Reject unknown keys. Accept an archived key only as an unchanged echo of a stored value on update. Reject adding, clearing or changing it. Archive used fields and retain authorized reads and exports subject to retention rules.
- Render with ACP controls in a fixed additional-fields section, ordered by metadata. Validate required values at the specified business transition so incomplete drafts remain editable. Filtering requires explicit field eligibility and an index suited to the query. Use GIN for supported containment queries where justified.
- At the committing transaction in [ADR-0023](2026-09-20-legal-invoicing-and-accounting-export.md), copy only approved printable fields into the immutable invoice snapshot, including source, key, revision, label resolved in the invoice document language (independent of the issuing user's UI), value, order and presentation needed for reproduction. For selections, freeze both the stable option key and its label in that language. Reprints read only that snapshot. Credit notes copy the original frozen header and applicable credited source fields unchanged. Never backfill from live records. Structured formats such as ZUGFeRD require a separate explicit mapping to a permitted element. PDF visibility alone grants no mapping.

For [collective workshop invoices](2026-10-19-collective-workshop-invoice-sources.md), print the invoiced customer's fields once in the header. Attach order and vehicle fields to each immutable order source block in display order. Never merge by field key across sources. Existing eligibility and activation gates still apply.

### 4. Separate local decisions from external effects

**Before a transition**, ACP evaluates a bounded catalogue of deterministic policies using local authoritative data. No network calls, arbitrary code or external callbacks while locks are held. For a manager threshold, record the policy revision, decision inputs, approver and outcome. Recheck authority, current inputs and effective policy atomically at execution. If material inputs or the revision change, re-evaluate and require a fresh approval where applicable. A pending request never becomes an approval through configuration changes. If a mandatory check cannot run, block the transition with an actionable reason.

**After a transition**, write a durable domain event in the same transaction as the business change (transactional outbox). Rollback leaves no deliverable event. Dispatch after commit outside the request transaction. A failing receiver cannot undo a completed order. CRM messages, PDF forwarding and ERP integration belong in external apps or automation services.

Reuse [ADR-0026](2026-10-09-public-api-keys.md) and the proposed [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md) contract. Preserve its tenant flag, key ownership, event-specific visibility, signing, retry, dead-letter, replay, revocation and human approval rules. For example, `workshop_order.status_changed` remains restricted to orders sourced by the endpoint's key. This remains the default. To include UI-created orders, first approve a separate event contract with its own scope, payload and site checks. Require an explicit tenant grant for that event and the permitted sites. Neither installation nor a site grant alone broadens ADR-0042.

Version public payloads and APIs independently of internal models. Keep existing event names and envelope semantics stable. Breaking changes require an explicit successor, migration window and retirement notice. Minimize payloads, exclude custom fields by default and recheck grants at delivery. Consumers deduplicate by event ID, tolerate out-of-order delivery and use idempotency keys for commands. Bound per-tenant delivery concurrency and request rates. Show authorized administrators endpoint health, last attempt, failure reason and audited replay controls without logging secrets or raw sensitive payloads.

### 5. Private apps and UI slots

An installation pins an app identity, publisher, version, compatible API versions, requested scopes, event subscriptions and declared UI contributions. Require explicit tenant consent and renewed consent for broader grants. Effective access is bounded by the principal, site, scopes and current domain permissions. Partner distribution shares the package only. Credentials, state and subscriptions remain separate per installation.

For site-owned operations, persist an explicit site allowlist per installation. A background service principal has no employee's active site. Intersect the installation list with active tenant sites, principal rights and event or command grants at execution and delivery. Missing grants authorize no sites. Newly created sites require explicit consent. This restriction applies to app installations and leaves existing key contracts unchanged. Use scoped service principals for phase 2. Revisit delegated OAuth only for interactive actions on behalf of a user.

ACP renders approved descriptors for fields, badges, hints, tabs and actions. Use localized German and English labels. All record actions use the Action Registry, Cmd+K, identical role checks and confirmations under [ADR-0036](2026-11-02-frontend-interaction-rules.md). Reject executable markup and foreign bundles. A complex external view would require separate approval for a sandboxed cross-origin iframe with a minimal, validated message protocol and no host credentials. MCP exposure requires separate tool authorization.

## Delivery sequence

1. **[Custom fields and print snapshots](../02-Feature-Specs/Platform/custom-fields.md).** Deliver an end-to-end fleet reference on the three supported entities with fixed UI placement and immutable reprints.
2. **Domain events and webhooks.** Reuse the public API delivery infrastructure, verify transactional publication and add only reviewed event contracts and operational controls.
3. **Validation and approval policies.** Start with required fields at transitions and amount-based approval. Keep the decision in the owning service.
4. **Private apps and declarative slots.** Support tenant installations, consent, version compatibility and revocation. Defer public distribution until demand justifies operating it.

## Acceptance cases

| When | Then |
|---|---|
| Tenant A activates a field and tenant B uses the same key | B sees only its own definition and values. A foreign definition ID is rejected. |
| An operator switches away from an order's authorized site | Neither direct lookup nor export exposes its field values. |
| An administrator renames or archives a printed field and edits the source value | The issued invoice reproduces its original label and value. |
| An approved order amount changes before execution | The old approval cannot authorize the changed amount. |
| An order transaction rolls back or a receiver times out after commit | Rollback emits nothing. A timeout leaves the committed order intact and retries use the same event ID. |
| An app loses access with a delivery queued | Delivery stops and subsequent commands cannot use the revoked grant. |
| A manifest requests script execution or an unauthorized action | ACP rejects the contribution. Neither the page nor Cmd+K exposes the action. |

## Consequences

### Positive

Tenants can configure supported variations independently. ACP can upgrade internal services without distributing customer code. A partner outage affects delivery rather than the posting transaction.

### Negative

ACP must maintain revision history, compatibility tests, operational tooling and explicit migrations. External integrations are eventually consistent. New synchronous business decisions require ACP engineering work.

### Neutral

Feature specifications own concrete permissions, limits, contracts and regression tests for each phase. A commercial tier does not confer data access.

## Alternatives Considered

| Option | Pros | Cons |
|---|---|---|
| Customer forks | Full freedom | Separate upgrades and divergent fixes |
| In-process plugins or remote validation hooks | Arbitrary synchronous logic | Shared runtime failures or unbounded lock duration |
| Visual form and workflow builders | Broad self-service | Unbounded interaction combinations and a second process runtime |
| Separate service per ACP module | Independent deployment | Distributed transaction and operational costs without solving tenant authorization |

## Open decisions

Before phase 1 ships, validate the proposed field limits against multilingual PDFs and confirm export permissions in the feature specification. Before adding integrations, review each event's audience and payload. Before interactive delegation, define consent, revocation and attribution for actions performed on behalf of a user.

## References

See the linked ADRs above and the [extension deferrals](../.architecture/deferrals.md#extension-architecture-adr-0053).

## Linear Tracking

| Field | Value |
|---|---|
| Project | Unassigned |
| Milestone | Unassigned |
| Phase 1 | [AUT-4279](https://linear.app/auto-core-platform/issue/AUT-4279) |
