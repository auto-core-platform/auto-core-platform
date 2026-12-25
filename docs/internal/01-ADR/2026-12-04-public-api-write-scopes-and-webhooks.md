---
title: "ADR-0042: Public API Write Scopes, Human-Gated Applies and Signed Webhooks"
date: "2026-12-04"
status: proposed
deciders: "Product Owner, Engineering Team"
linear-project: "Partner-API: Schreibzugriff und Webhooks"
linear-milestone: "N2"
linear-issue: "AUT-1145"
tags:
  - adr
  - api
  - security
  - auth
  - webhooks
  - agents
  - multi-tenancy
  - audit
---

# ADR-0042: Public API Write Scopes, Human-Gated Applies and Signed Webhooks

## Status

**Proposed — 2026-12-04.** Implements [AUT-1145](https://linear.app/auto-core-platform/issue/AUT-1145) and resolves [AUT-874](https://linear.app/auto-core-platform/issue/AUT-874) (section 3).

**Amends:**

- [ADR-0026](2026-10-09-public-api-keys.md) section 1 (principal), section 5 (write scopes, which needed this amendment), section 6 (decision order), section 7 (write requests name their site) and section 9 (audit). Everything else in ADR-0026 stays in force.
- [ADR-0041](2026-12-04-online-appointment-booking.md) sections 1 and 2: appointment-type management and the default seed are also available when `public_api_write` is on, with `online_booking` off (section 4). ADR-0041 carries the back-reference.
- [ADR-0034](2026-11-02-custom-tenant-roles.md) section 7 for keys that hold a write scope: they are no longer read-only, and their scopes are bounded by the creator's and owner's permissions (section 3). Read-only keys keep the ADR-0034 behaviour.

**Depends on** [ADR-0041](2026-12-04-online-appointment-booking.md) (online booking): appointment types, holds, explicit `{ tenantId, siteId }` planner calls and server-side bay choice.

Builds on [ADR-0013](2026-04-15-row-level-multi-tenancy.md), [ADR-0022](2026-08-31-site-operational-scope.md), [ADR-0015](2026-05-26-audit-tracing-and-operational-logging.md), the [agent policy](../02-Feature-Specs/Platform/agent-policy.md), [dry run](../02-Feature-Specs/Platform/dry-run.md), [MCP server](../02-Feature-Specs/Platform/mcp-server.md) and [pending actions](../02-Feature-Specs/Platform/pending-actions.md) specs.

This ADR changes no product code. The N2 code tickets cite it: N2-2a [AUT-1149](https://linear.app/auto-core-platform/issue/AUT-1149), N2-2b [AUT-1152](https://linear.app/auto-core-platform/issue/AUT-1152), N2-3a [AUT-1156](https://linear.app/auto-core-platform/issue/AUT-1156), N2-3b [AUT-1157](https://linear.app/auto-core-platform/issue/AUT-1157), N2-4 [AUT-1158](https://linear.app/auto-core-platform/issue/AUT-1158), N2-5 [AUT-1159](https://linear.app/auto-core-platform/issue/AUT-1159). Section 13 lists the rules they test.

## Context

ADR-0026 shipped read-only tenant API keys ([AUT-411](https://linear.app/auto-core-platform/issue/AUT-411)) and left write scopes and webhooks out. Partners, and later phone agents, need to request appointments and learn about order status changes. Two shortcuts are off the table:

- An unchecked connector (for example a ChatGPT action with a full-access key) that writes straight into the workshop calendar. A shop would lose control of what an outside model commits on its behalf.
- Polling as the only way to learn about changes. It is slow and costly for partners.

ACP already has the parts for a safe write path. The MCP write pipeline evaluates [agent policy](../02-Feature-Specs/Platform/agent-policy.md) tiers, previews with a rollback transaction (`would_change`), stores `PROPOSE` results as `AgentProposal` pending actions for human approval, and replays retries through `McpWriteCommandReceipt` keyed by `command_id`. `DomainEventStoreService.appendInTx` writes `DomainEvent` rows under a per-tenant advisory lock and skips the insert during dry run (AUT-536). The permission catalogue (ADR-0034) already maps the read scopes to permissions through `apiKey(...)` entries in `operation-table.classified.ts`.

Today that pipeline assumes a human on whose behalf an agent acts: `McpWriteToolContext` carries `onBehalfOfUserId`, `McpWriteCommandReceipt.on_behalf_of_user_id` is required, replay checks the user's site memberships, and the site comes from the user's active site. A key has none of these. Section 1 says what replaces them.

## Decision

### 1. Write principal

- A write request authenticated by a tenant API key runs as the service principal from ADR-0026 section 1. Its identity in the write pipeline is **`api_key:<keyId>`**. It is never recorded as the key's creator or owner, and never as an anonymous system actor.
- **Pipeline changes (N2-2b).** The pipeline context becomes a principal union: a user (today's `onBehalfOfUserId`) or an API key (`apiKeyId`). For a key principal:
  - `McpWriteCommandReceipt` stores `api_key_id` and leaves `on_behalf_of_user_id` null. A check constraint requires exactly one of the two.
  - `AgentProposal` stores `created_by_agent = api_key:<keyId>`, and gets nullable `api_key_id` and `site_id` columns with an index on `(tenant_id, api_key_id, site_id, status)`.
  - Neither row holds a user id until a human decides the proposal (`decided_by`).
  - The site comes from the request body's `site_id`, through the explicit `{ tenantId, siteId }` planner path that ADR-0041 (N1-2b) introduces. It never comes from an ambient site context, because a key has none.
  - Replay authorization checks the key (same key, not revoked, still holds the scope, flag on, owner check passes) and that the receipt's site is still active. It does not check site memberships.
- `API_KEY` still is not a `TenantMemberRole`. Deny by default (ADR-0026 section 1) applies unchanged: a route accepts a key only when it carries `@RequirePublicApiScope(<scope>)`.
- When a human approves a proposal, the apply runs as that human, with their membership, site membership and permissions. The audit entry records both: `proposed_by = api_key:<keyId>`, `applied_by = <userId>`.

### 2. Scopes

- Write scopes are `<resource>:write` (ADR-0026 section 5). They are part of the closed enum in `public-api-scopes.ts`. No wildcard exists, and `:write` never implies `:read`.
- **v1 scopes added by this ADR:**

| Scope | Allows | Permission (ADR-0034) | Tier for `api_key:*` |
|---|---|---|---|
| `appointments:write` | Request a workshop appointment at a named active site (section 4) | `workshop.order.create` (site scope), plus `customer.create` and `vehicle.create` (tenant scope) | `PROPOSE`, hard-clamped |
| `order-status:read` | Look up the status of one workshop order by order number **and** licence plate (section 2.1) | `workshop.order.read` (site scope) | not applicable |

- New write scopes need an amendment to this ADR. Each must name its pipeline action, its permission and its tier for `api_key:*` principals.

#### 2.1 `order-status:read`

- `GET /api/public/v1/order-status?number=<orderNumber>&plate=<plate>`. Both must match one workshop order of the tenant at an active site (plate normalised: uppercase, no spaces or hyphens). Otherwise **404**, with the same body for "no such order" and "plate does not match". There is no list endpoint.
- Response: order number, status, site name, scheduled start and end, promised time, time of the last status change. No customer name, contact data, prices, line items or mechanic names.
- Rationale: a phone agent answers "is my car ready?" for a caller who knows both values. It cannot enumerate the shop's orders. The scope is narrower than `workshop-orders:read`.

### 3. A key cannot hold a right its creator lacks (AUT-874)

- `public-api-scopes.ts` and the `apiKey(...)` operation entries map every scope to the permissions in section 2 (read scopes keep their existing mapping, for example `customers:read` → `customer.read`).
- **Holding a permission.** A member holds a tenant-scoped permission when `PermissionResolver` grants it. A member holds a site-scoped permission **at site S** when `PermissionResolver` grants it **and** the member has an active `SiteMembership` at S joined to an active `TenantMember` (ADR-0022). The resolver alone has no site dimension. The grant rule and the owner check below both use this definition.
- **Grant rule.** Creating a key succeeds only when the creating member holds every permission of every requested scope. A site-scoped permission must be held **at every active site of the tenant**, because a key is tenant-wide (ADR-0026 section 7) and can name any active site. Otherwise the request fails with **403 `API_KEY_SCOPE_EXCEEDS_CREATOR`**, names the first missing scope, and creates nothing. This is the ADR-0034 rule for roles: an actor grants only rights they hold. OWNER or ADMIN status does not bypass it; an ADMIN who is not a member of every active site cannot grant `appointments:write` or `order-status:read`.
- **Scopes are immutable.** A key's scope set cannot be edited after creation. A change means a new key, then revoking the old one (ADR-0026 section 10). So the grant rule applies at exactly one point.
- **Write scopes are rechecked on every request.** A key that holds any `:write` scope has an accountable member, `owner_user_id`, set to the creator at creation. An OWNER may transfer ownership to a member who passes the grant rule. Each write request rechecks that the owner still has an active membership and holds the scope's permissions at the request's `site_id`. If not: **403 `API_KEY_OWNER_LACKS_SCOPE`**, audited `REFUSED`. Read scopes keep today's behaviour (grant-time check only), so read integrations do not break when an employee leaves.
- Keys created before this ADR hold only read scopes and are not re-validated. The admin UI lists their creator so the tenant can review them.

### 4. Appointment requests: PROPOSE, never AUTO

**Request.** `POST /api/public/v1/appointments` with:

| Field | Rule |
|---|---|
| `site_id` | required; an active site of the key's tenant |
| `appointment_type_id` | required; an active `WorkshopAppointmentType` of the tenant (ADR-0041 section 2). `is_online_bookable` is not required; it governs the anonymous page only. |
| `scheduled_start_at` | required; on the site's slot grid, inside opening hours, at least 2 h and at most 90 days ahead (code constants in v1) |
| `customer` | required: `{ name, email, phone? }`. Never an id: the partner may hold no read scope. |
| `vehicle` | required: `{ plate, make?, model? }` |
| `reported_issue` | optional, at most 500 characters |

- The server computes the end time from the type's `default_duration_minutes`, rounded up to `slot_minutes`, and picks the bay by the ADR-0041 rule (first free bay in slot-engine order, `sort_order` then `id`, holds counted). The partner never sends or sees a bay, mechanic, price, part reservation or loaner. The existing `propose_workshop_booking` input (`bay_id`, `mechanic_id`, `position_lines`, `loaner_*`) is **not** exposed.
- **Errors.** A live request or dry run that fails validation returns **422 `PUBLIC_API_APPOINTMENT_INVALID`** with one reason: `OFF_GRID`, `OUTSIDE_HOURS` (includes holidays), `TOO_SOON`, `TOO_FAR_AHEAD` or `TYPE_INACTIVE` (unknown, inactive or another tenant's type). If no bay is free for the window at submit, **409 `PUBLIC_API_SLOT_UNAVAILABLE`** and no proposal is created. A missing, malformed or inactive `site_id` fails earlier (section 7, step 7a).
- **Independent of `online_booking`.** Submit and dry run use only these steps of the ADR-0041 section 5 verify path: step 2 (site lock, `lockSitesAndAssertActive`), step 3 (slot validity through `findWorkshopSlots`, with opening hours, holidays and grid, but with this section's 2 h lead time and 90-day horizon instead of the site's online settings) and step 5 (pick and lock a bay, `assertBayFree` counting holds). Step 1 (online flag, site published, `is_online_bookable`) and step 4 (online caps, open holds, per-person limits) do **not** apply. No hold is written. A partner request works with `online_booking` off and without published online-booking settings. Appointment-type management and the default seed are available when **either** `online_booking` or `public_api_write` is on (this amends ADR-0041 sections 1 and 2; N2-4 builds the shared settings entry).
- N2-2b adds a pipeline action `public_api_appointment` (policy action `workshop.public_appointment`, platform default `PROPOSE`, hard-clamped). Its executor reuses the booking-package code for the order part. A tenant rule may make it stricter (`HUMAN_ONLY` refuses), never `AUTO`.

**Outcome.**

- For `api_key:*` principals the policy evaluator clamps every write action to **at least `PROPOSE`**. A tenant rule set to `AUTO` does not loosen it. The agent policy spec allows `AUTO` for narrow, reversible actions under an amount limit; v1 uses that exception for no public write, and specifically not for appointment requests. Allowing `AUTO` for an `api_key:*` principal needs an amendment to this ADR.
- The response is **202** with a fixed projection: `status: "needs_approval"`, `pending_action_id`, `scheduled_start_at` and the computed `scheduled_end_at`, `would_change` reduced to `{ entity, op, provisional }` items (dry run spec), and `trace_id`. It never includes the pipeline's `proposal.payload` or `preview`, a bay, or customer matches. A replay returns the same projection. Nothing is committed: no customer, vehicle or workshop order exists until a human approves.

**Approval.**

- A human with the permissions in section 2 at the request's site decides the proposal in the pending-actions inbox. Approving asks for one choice, the only field the approver adds: link the customer and vehicle to existing records (`customer_id`, `vehicle_id`; staff may search, the partner never sees matches) or create new ones from the request. Time, bay and type are not editable. A different time means rejecting, and the partner sends a new request.
- Because approval needs that choice, `POST /api/agent-proposals/batch-apply` refuses these proposals with a per-id `failed` result and reason `DECISION_INPUT_REQUIRED`. The registry approve action (also from Cmd+K) opens the same dialog that collects the choice.
- The apply runs in one transaction: create or link customer and vehicle, then the ADR-0041 section 5 staff accept path (`lockSitesAndAssertActive`, then `assertCanBook`: bay lock and `assertBayFree` counting holds) to create a `SCHEDULED` workshop order with `appointment_type_id` and `source_api_key_id = <keyId>`.
- If the slot is no longer free, the apply fails, nothing is created, and the proposal becomes `FAILED` (the existing terminal state) with reason `SLOT_TAKEN`.
- **Expiry.** For these proposals `expires_at = min(created_at + 7 days, scheduled_start_at)`. A sweeper (the ADR-0041 cron mechanism, every 5 minutes) sets `EXPIRED` on `PENDING` rows past `expires_at`, so expiry does not wait for someone to open the proposal.
- The partner learns every outcome through `appointment.proposal.decided` (section 8): `approved` (with the final time and order number), `rejected`, `failed` (with reason) or `expired`.

**Limits.**

- **No hold in v1.** A partner request does not occupy a bay. It is checked against holds and bookings at submit (preview) and again at apply.
- The ADR-0041 online caps (`daily_online_cap`, `online_share_percent`) do not apply. They bound anonymous traffic. Partner requests are bounded by the per-key rate limit (ADR-0026 section 8) and by at most **20 open proposals per key and site**, where open means `PENDING AND expires_at > now`. The count and the insert run in one transaction under an advisory lock on `(tenant_id, api_key_id, site_id)`. More returns **429 `PUBLIC_API_PROPOSAL_LIMIT_REACHED`**. The number lives in code; a tenant setting is a follow-up.

**Personal data in the pipeline.**

- The request carries end-customer data (name, email, phone, plate, free text). `public_api_appointment` must register a mask function, and **every** `agent_action_logs` row of the proposal's trace uses it: the live and dry-run pipeline rows and the decision rows (approve, reject, fail), which today copy `payload_json` into `inputSummary`. Those rows store no name, email, phone or `reported_issue`, only the plate truncated to its first two characters, the type and the slot. The receipt's stored response is the 202 projection above and holds no personal data.
- `AgentProposal.payload_json` and `preview_json` keep the data only as long as needed. The ADR-0041 sweeper anonymises them (drops name, email, phone, plate, make, model and `reported_issue`) 90 days after the proposal reaches a terminal state: `REJECTED`, `EXPIRED`, `FAILED` or `EXECUTED` (a stuck `APPROVED` row is treated the same, as a crash fallback). The clock is `decided_at`, or `updatedAt` for rows the sweeper expired. After `EXECUTED` the data lives on in customer, vehicle and order under their own retention. This matches ADR-0041 section 9.3.

**Realtime.** A key request has no user context, so the Prisma realtime extension emits nothing for it. As ADR-0041 section 5 does for public transitions, the submit, the sweeper and flag-off expiry call `DashboardRealtimeService.emitEntityUpdated(tenantId, …)` for each affected proposal after commit, so the pending-actions inbox refreshes.

**Relation to online booking (ADR-0041).** Two channels, two human gates, on purpose. Anonymous end customers become a `WorkshopBookingRequest` that staff accept or reject. Partners authenticate with a key under the tenant's data processing agreement (section 10) and become pending actions. A partner request never creates a `WorkshopBookingRequest`, and an online request never creates a pending action. N2-4 decides whether the planner shows both in one layer.

### 5. `dry_run`

- Every public write route supports `?dry_run=true` and `X-Dry-Run: true` (dry run spec). It runs the same checks as the live call (section 7) and counts against the same rate-limit budget.
- A dry run returns the preview (`dry_run: true`, `would_change`, the chosen bay-free slot or the conflict, the tier the live call would get) and then:
  - **never emits a `DomainEvent`** (`DomainEventStoreService.appendInTx` returns `null` under `DryRunStorage`),
  - never creates a pending action,
  - never claims an idempotency receipt,
  - never enqueues or sends a webhook delivery (the `SideEffectGuard` blocks queue and external HTTP ports).
- One `agent_action_logs` row is written per dry run, outside the rollback transaction, marked as dry run. It is the only persisted effect.

### 6. `Idempotency-Key` is the `command_id`

- Every live public write requires the header **`Idempotency-Key`**, a UUID. Its value is the pipeline's `command_id`, and the receipt is `McpWriteCommandReceipt` keyed by `(tenant_id, command_id)`.
- Missing or non-UUID header on a live write: **400 `IDEMPOTENCY_KEY_REQUIRED`**. A dry run ignores the header.
- Same key, same API key, same route and same body fingerprint: the stored outcome is replayed (`replayed: true`) after the current authorization checks (section 1). A key revoked in the meantime gets 401, not the replay.
- Same `Idempotency-Key` with another API key, route, body or site: **409 `MCP_COMMAND_IDEMPOTENCY_CONFLICT`**, nothing executed, and the response does not say which key owns the id. Today the pipeline answers a different principal with 403; N2-2b changes that to the 409 for key principals.
- A retry while the first call is still running: **409 `MCP_COMMAND_IN_FLIGHT`** (existing). The client retries with the same key.

### 7. Flag `public_api_write` and decision order

- `public_api_write` is a per-tenant flag, stored as `Tenant.public_api_write_enabled Boolean @default(false)` (the pattern of `online_booking_enabled` in ADR-0041). **Default: off.** It gates write scopes and webhook delivery together.
- Unlike `online_booking`, which tenant admins switch themselves, only a **platform super-admin** switches `public_api_write` on, because it hands tenant data to third parties. The switch-on call fails with **409 `PUBLIC_API_WRITE_LEGAL_CONFIRMATION_REQUIRED`** unless the tenant has at least one recorded partner confirmation (section 10). A tenant OWNER or ADMIN can switch it **off** at any time.

| Behaviour | Flag off | Flag on |
|---|---|---|
| Read scopes and read keys | As today (ADR-0026) | As today |
| Partner confirmations (section 10) | OWNER records; ADMIN reads | OWNER records; ADMIN reads |
| Granting a `:write` scope on key creation | 403 `PUBLIC_API_WRITE_DISABLED` | Allowed, subject to section 3 |
| Write routes, live and dry run | 403 `PUBLIC_API_WRITE_DISABLED`, audited `REFUSED` | Sections 1 to 6 |
| Webhook management: create, update, rotate secret, enable, delete, replay, resend from dead letter | 403 `PUBLIC_API_WRITE_DISABLED` | Section 8 |
| Webhook deliveries | Not created. Queued attempts are paused. A paused delivery dead-letters when its 24 h window ends, and that dead letter does not count towards auto-disable. | Sent |
| Admin UI for write scopes and webhooks | Hidden | Shown to OWNER and ADMIN |
| Open proposals from `api_key:*` principals | Switching off sets them `EXPIRED` in the same transaction. No webhook is sent, since delivery is off. | Section 4 |
| Switching back on | Expired proposals and dead letters stay as they are. Nothing is restored or replayed automatically. | |

**Decision order** for a Bearer `acp_live_` token. Rows marked "write" apply only to routes that require a `:write` scope.

| Step | Failure | Response | Audited | Consumes budget |
|---|---|---|---|---|
| 1. Parse and verify the secret | as ADR-0026 | 401 | no | no |
| 2. Revoked or expired | as ADR-0026 | 401 | `REFUSED` | no |
| 3. Route scope mapping | no `@RequirePublicApiScope` | 403 | `REFUSED` | no |
| 4. Flag (write) | `public_api_write` off | 403 `PUBLIC_API_WRITE_DISABLED` | `REFUSED` | no |
| 5. Scope held | key lacks the route scope | 403 | `REFUSED` | no |
| 6. Per-key budget | window exhausted | 429 + `Retry-After` | `REFUSED` | yes |
| 7a. Site (write) | `site_id` read from the raw body is missing, malformed or not an active site of the tenant | 422 `PUBLIC_API_SITE_INVALID` | `REFUSED` | yes |
| 7b. Owner check (write) | section 3, at that site | 403 `API_KEY_OWNER_LACKS_SCOPE` | `REFUSED` | yes |
| 8. `Idempotency-Key` (live write) | missing or not a UUID | 400 `IDEMPOTENCY_KEY_REQUIRED` | yes | yes |
| 9. Handler | validation, conflicts, limits | 4xx with code | yes | yes |

A key with a write scope keeps working for its read scopes when the flag is off.

### 8. Webhooks

**Contract: [Standard Webhooks](https://www.standardwebhooks.com/).**

- Each request carries `webhook-id`, `webhook-timestamp` (Unix seconds) and `webhook-signature`. The signature is `v1,<base64 HMAC-SHA256>` over `<webhook-id>.<webhook-timestamp>.<raw body>` with the endpoint secret (`whsec_` plus base64 of 32 random bytes).
- `webhook-id` is stable for one event and one endpoint across all retries and replays, so receivers can deduplicate on it.
- **Every attempt, retry, resend and replay sets `webhook-timestamp` to its own send time and is signed again.** Signatures are never cached or reused. Receivers reject a timestamp more than **5 minutes** from their clock; the developer docs and the sample verifier enforce this tolerance.
- Body: `{ "type", "id", "sequence", "occurred_at", "data" }`. `sequence` is the `DomainEvent.sequence`, sent as a **string**. It increases within a tenant but is not contiguous (it is a platform-wide counter), so receivers order by it and must not infer missing events from gaps. The gaps reveal only platform-wide event volume, which is accepted. Delivery order is not guaranteed.

**Endpoints and events.**

- OWNER and ADMIN create and manage endpoints in the admin UI (N2-4). There is no public management or replay route in v1. Each endpoint belongs to one tenant and one API key and subscribes to event types. It receives an event type only while its key holds the required scope. Revoking the key disables its endpoints at once and stops their queued deliveries.
- v1 event types (N2-5 defines the `DomainEvent` types and payloads):

| Event | Required scope | Sent for |
|---|---|---|
| `appointment.proposal.decided` | `appointments:write` | proposals of the endpoint's own key; outcome `approved`, `rejected`, `failed` (with reason) or `expired` |
| `workshop_order.status_changed` | `order-status:read` | only workshop orders with `source_api_key_id` = the endpoint's key |

- Payloads carry ids, number, status and times only, no customer contact data (section 10).
- Events are created only by committed changes. A dry run never produces one (section 5).

**Secrets: envelope-encrypted, not hashed.**

- The sender must sign, so it needs the plaintext secret. A hash (bcrypt, scrypt or other) is not an option. Each secret is stored **envelope-encrypted**: a random 256-bit data key per secret encrypts the secret with AES-256-GCM. The data key is wrapped by a key-encryption key (KEK) that lives outside the database (GSM secret in v1; Cloud KMS allowed behind the same port). The row stores ciphertext, IV, tag, wrapped data key and `kek_version`. The additional authenticated data binds `tenant_id`, `endpoint_id` and `secret_id`, so a ciphertext cannot be moved onto another row.
- If the KEK is missing, endpoint creation returns **503 `WEBHOOKS_NOT_CONFIGURED`** and no delivery is sent (fail closed, as `API_KEYS_NOT_CONFIGURED` in ADR-0026).
- The secret is shown once, on creation or rotation. It is never logged, never returned by list or read endpoints, and never written to an audit snapshot.
- KEK rotation re-wraps the data keys. It does not touch the secret ciphertext and does not change any partner secret.

**Rotation with two secrets.**

- An endpoint has at most **two active secrets**. Rotating adds a new secret and gives the old one an expiry (default 24 h, at most 7 days). While both are active, each delivery carries both signatures, separated by a space in `webhook-signature`, as Standard Webhooks allows. After expiry the old secret is deleted. A third secret cannot be added while two are active: **409 `WEBHOOK_SECRET_LIMIT_REACHED`**, unless the request confirms that the previous one is invalidated now (AUT-3514).

**Fan-out, retries, dead letter, auto-disable, replay.**

- Fan-out runs in the domain event consumer, after commit, never inside the request transaction. Each matching endpoint gets one delivery row.
- A delivery succeeds on any 2xx within the timeout. Anything else is a failed attempt.
- **Schedule: 1 initial attempt plus 8 retries, 9 attempts in all, inside 24 h from the first attempt.** Retry delays: 10 s, 1 min, 5 min, 30 min, 2 h, 5 h, 8 h, 8 h (about 23.6 h in total), each with ±10 % jitter. A retry that would fall after the 24 h mark is sent at the 24 h mark.
- After the last failure the delivery moves to the **dead letter** list, kept 30 days. OWNER and ADMIN see it in the UI and can resend it.
- **Auto-disable.** An endpoint is disabled when a delivery dead-letters and the endpoint had no successful delivery in the previous 72 h, or at once on HTTP 410. Dead letters caused by the flag pause do not count. Tenant OWNER and ADMIN are notified. Re-enabling is a human action.
- **Replay by sequence.** In the UI, OWNER or ADMIN re-enqueue the events of one endpoint with `sequence >= from_sequence` and `occurred_at` within the last 30 days. Replays use the key's current scopes, not the scopes it had when the event happened, and keep the original `webhook-id`. Domain events are not purged today; a future retention job must keep at least 30 days.

**SSRF-safe sender.**

- URL rules, checked on create, on update and **before every attempt**: `https` only; port 443 only in v1; a host name, not an IP literal; no user info in the URL. Violations on create or update: **422 `WEBHOOK_URL_NOT_ALLOWED`**.
- On each attempt the sender resolves the host and **allows only globally reachable unicast addresses**: any address that the IANA IPv4 and IPv6 special-purpose registries mark as not globally reachable is refused. If **any** resolved address is refused, the attempt fails. The sender then connects to a validated address (**IP pinning**). TLS uses the host name for SNI and certificate checks. This blocks DNS rebinding between check and connect.
- The deny rule covers at least (and H3 tests each): IPv4 `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10` (CGNAT), `127.0.0.0/8` (loopback), `169.254.0.0/16` (link-local, includes the `169.254.169.254` metadata address), `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`; IPv6 `::/128`, `::1/128`, `::/96`, `::ffff:0:0/96`, `64:ff9b::/96`, `64:ff9b:1::/48`, `100::/64`, `2001::/32` (Teredo), `2001:db8::/32`, `2002::/16` (6to4), `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8`. Host names `metadata.google.internal` and `metadata` are refused by name.
- **No redirects.** A 3xx is a failed attempt.
- **Limits.** 10 s total per attempt (connect, TLS, response). Request body at most 256 KB. The sender reads at most 64 KB of the response and then closes the connection. No proxy from the environment is used.

### 9. Audit and revoke

- Every key-authenticated request, including dry runs, writes one `agent_action_logs` row (`actor_type = API_KEY`, `api_key_id`, scope, tier, outcome, trace id), as in ADR-0026 section 9.
- Webhook management, ownership transfer, the legal confirmation and the flag switch are session actions by a human. They write `audit_logs` entries with that user as actor, never as `API_KEY`. Snapshots never contain secrets.
- Proposal decisions write the pending-action decision audit with `proposed_by` and `applied_by`.
- Each delivery attempt is recorded (endpoint, event id, attempt number, status code or error class, duration). Request and response bodies are not stored.
- Revocation stays immediate (ADR-0026 section 6): the next request gets 401, the key's endpoints are disabled, its queued deliveries stop. Its open proposals stay pending for a human to decide and are marked as coming from a revoked key.

### 10. Legal

- **The tenant is the controller.** ACP processes on the tenant's behalf (as in ADR-0041 section 9). The partner that holds a key is a recipient the tenant chose.
- **Before a shop grants write access**, an OWNER records a **partner confirmation** in the admin UI: the partner's name, that a data processing agreement or other legal basis with that partner exists, and the purpose. A tenant has one confirmation per partner. Creating a key with a write scope must reference one confirmation; without it the request fails with **422 `PUBLIC_API_WRITE_LEGAL_CONFIRMATION_REQUIRED`**. Withdrawing a confirmation revokes its keys. Confirmations are audited. Without at least one, the flag cannot be switched on (section 7).
- **Purpose limitation and minimal payloads.** Scopes are narrow. `order-status:read` needs order number and plate and returns no personal data. Webhooks cover only the key's own proposals and the orders they created, with no customer contact data.
- **No exfiltration to LLMs.** ACP does not forward API or webhook data to an LLM provider. No real tenant data reaches an external model until [AUT-395](https://linear.app/auto-core-platform/issue/AUT-395) (processing location and DPA) is done. A partner's own use of a model is the tenant's decision under its agreement with that partner.
- **Audit and immediate revoke** (section 9) give the tenant the record and the kill switch its controller duties need.

### 11. Error codes

New codes go into `apps/core-api/src/common/errors/catalog/<module>.json` with `public: true`, followed by `npm run error-codes:generate`: `API_KEY_SCOPE_EXCEEDS_CREATOR`, `API_KEY_OWNER_LACKS_SCOPE`, `PUBLIC_API_WRITE_DISABLED`, `PUBLIC_API_WRITE_LEGAL_CONFIRMATION_REQUIRED`, `PUBLIC_API_PROPOSAL_LIMIT_REACHED`, `PUBLIC_API_APPOINTMENT_INVALID`, `PUBLIC_API_SLOT_UNAVAILABLE`, `PUBLIC_API_SITE_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`, `WEBHOOKS_NOT_CONFIGURED`, `WEBHOOK_URL_NOT_ALLOWED`, `WEBHOOK_SECRET_LIMIT_REACHED`. The existing `MCP_COMMAND_IDEMPOTENCY_CONFLICT` and `MCP_COMMAND_IN_FLIGHT` are added to the client-safe list, since public clients now receive them.

### 12. Out of scope (v1)

- `AUTO` for any public write; holds for partner requests; editing time or bay before approval.
- Per-site keys; a tenant setting for the open-proposal limit.
- A public route to manage or replay webhooks.
- Write scopes other than `appointments:write`.

### 13. Testable rules for the N2 tickets

| Id | Rule | Ticket |
|---|---|---|
| W1 | Key creation with a scope whose permission the creator lacks at any active site returns 403 `API_KEY_SCOPE_EXCEEDS_CREATOR`, and no row exists. Example: an ADMIN who is a member of site A only, in a tenant with active sites A and B, requests `appointments:write`. | N2-2a |
| W2 | A write request whose key owner lost the permission at the request's site returns 403 `API_KEY_OWNER_LACKS_SCOPE`. A read request with the same key still succeeds. | N2-2a |
| W3 | A key without the route's `:write` scope gets 403 on that write route. A route without a scope mapping returns 403 for any key (ADR-0026). | N2-2a |
| W4 | With `public_api_write` off: write routes and every webhook management verb return 403 `PUBLIC_API_WRITE_DISABLED`, granting a write scope is rejected, read routes behave as today, no delivery is sent. | N2-2a, N2-3a |
| W5 | Switching the flag on with no partner confirmation returns 409 `PUBLIC_API_WRITE_LEGAL_CONFIRMATION_REQUIRED`. Creating a write key without a confirmation reference returns 422 with the same code. Withdrawing a confirmation revokes its keys. | N2-2a |
| W6 | Switching the flag off sets the tenant's open `api_key:*` proposals to `EXPIRED`; switching it on restores none. | N2-2a |
| W7 | (a) A tenant rule `AUTO` for `workshop.public_appointment` is rejected with `AGENT_POLICY_LOOSER_THAN_PLATFORM`. (b) With an effective rule of `AUTO` (platform-level row in the test, or an evaluator unit test), an `api_key:*` request still evaluates to `PROPOSE` and returns 202 `needs_approval`. No customer, vehicle or workshop order exists until a human approves. The 202 body and its replay contain no `payload`, `preview`, bay or customer match. | N2-2b |
| W8 | A dry run creates no `DomainEvent`, no pending action, no idempotency receipt and no delivery. | N2-2b |
| W9 | Same `Idempotency-Key` and body replays. Different body, route, site or API key returns 409 `MCP_COMMAND_IDEMPOTENCY_CONFLICT`. Missing header returns 400 `IDEMPOTENCY_KEY_REQUIRED`. A concurrent duplicate returns 409 `MCP_COMMAND_IN_FLIGHT`. | N2-2b |
| W10 | The receipt and the pending action of a key request hold `api_key_id` and no user id. After approval, audit records `proposed_by = api_key:<keyId>` and `applied_by = <userId>`. | N2-2b |
| W11 | Approving a proposal whose slot is now covered by an ADR-0041 hold or a staff booking creates nothing and sets `FAILED` with reason `SLOT_TAKEN`. A partner request creates no `WorkshopBookingRequest` and does not count against `daily_online_cap`. | N2-2b |
| W12 | A `PENDING` proposal past `min(created_at + 7 days, scheduled_start_at)` is set `EXPIRED` by the sweeper without anyone opening it. | N2-2b |
| W13 | With 20 open proposals for one key and site, the next request returns 429 `PUBLIC_API_PROPOSAL_LIMIT_REACHED`, also when two requests race. | N2-2b |
| W14 | `order-status:read` returns 404 with the same body for an unknown number and for a wrong plate, and the response contains no customer data. | N2-2b |
| W15 | With `online_booking` off and no published online-booking settings, a partner request proposes and applies, and is not counted against online caps. | N2-2b |
| W16 | An off-grid, out-of-hours, too-soon, too-far or inactive-type request returns 422 `PUBLIC_API_APPOINTMENT_INVALID` with that reason; a window with no free bay returns 409 `PUBLIC_API_SLOT_UNAVAILABLE`; a missing or inactive `site_id` returns 422 `PUBLIC_API_SITE_INVALID` before the owner check. | N2-2b |
| W17 | No `agent_action_logs` row of the proposal's trace (live, dry run, approval, rejection, failure) contains a name, email, phone or `reported_issue`. Proposal payloads are anonymised 90 days after `REJECTED`, `EXPIRED`, `FAILED` or `EXECUTED`. Batch apply refuses these proposals with `DECISION_INPUT_REQUIRED`. | N2-2b |
| H1 | Signatures verify with the Standard Webhooks reference algorithm. During rotation both signatures are present and each verifies. A retry carries a new `webhook-timestamp` and a new signature, and the same `webhook-id`. | N2-3a, N2-3b |
| H2 | The stored secret row has no plaintext and no hash, only envelope ciphertext. Changing `tenant_id` or `endpoint_id` makes decryption fail. | N2-3a |
| H3 | Each listed range, a redirect, a response slower than 10 s and an oversized response are refused or cut off. A host that resolves to a refused address after registration is refused at send time. | N2-3a |
| H4 | A failing endpoint gets 9 attempts within 24 h, then a dead letter. Auto-disable ignores dead letters caused by the flag. Replay by `from_sequence` resends with the original `webhook-id`. | N2-3b |
| H5 | Revoking a key disables its endpoints and stops its queued deliveries. | N2-3b |
| H6 | `workshop_order.status_changed` is delivered only for orders whose `source_api_key_id` is the endpoint's key. | N2-5 |

## Implementation notes (AUT-1152)

AUT-1152 implements the public appointment request (`POST /public/v1/appointments`) through the existing MCP write pipeline. Deviations and clarifications:

- **One pipeline.** `McpPublicApiWriteService` calls `runMcpWritePipeline` with the execution name `public_api_appointment` (not a second MCP tool). The pending-action executor is `workshop.public_appointment`. Its platform default is PROPOSE; an AUTO result for an API-key principal is clamped to PROPOSE.
- **Principal.** `api_key:<id>` is the agent id on proposals, receipts and audit. Receipts and proposals carry `api_key_id`; `on_behalf_of_user_id` is nullable with a CHECK that exactly one of both is set.
- **Idempotency.** `Idempotency-Key` (UUID) is the `command_id`. A replay returns the stored receipt; another key or another site gets 409 `MCP_COMMAND_IDEMPOTENCY_CONFLICT`. Live calls without a key get 400 `IDEMPOTENCY_KEY_REQUIRED`.
- **Dry run.** `dry_run=true` is handled by the pipeline itself (`@DryRunSelfHandled()` opts out of the generic interceptor) and writes no order, proposal, receipt or DomainEvent.
- **Slots.** `GET /public/v1/appointments/slots` is covered by the `appointments:write` scope; the bay is never exposed.
- **Conflicts.** 409 `PUBLIC_API_SLOT_UNAVAILABLE` at submit and again at apply (`assertCanBook`); 422 `PUBLIC_API_APPOINTMENT_INVALID` for window and input errors.
- **Bay at submit.** The bay is chosen at submit and reused at apply. If it is taken meanwhile, apply answers 409 even when another bay is free (no holds).
- **Key only.** Both routes reject a signed-in session member with 403; only an API key may call them.
- **Proposal expiry** is min(7 days, requested start).
- **Not implemented** (follow-ups): reschedule/cancel, `order-status:read`, source key on the order, approver link, batch-apply decision input, expiry/anonymisation sweeper, per-key proposal limit, realtime emit, owner scope check, webhook delivery rows.

## Implementation notes (AUT-1157)

- **Task runner adapter.** Cloud Tasks is not wired for webhooks in QA, so the cron runner `webhook-delivery-runner` (every minute; Cloud Scheduler in `http` mode) fans out and sends. Retry timing lives on `webhook_deliveries.next_attempt_at`, not in the runner, so a Cloud Tasks adapter only changes who calls `WebhookDispatchService`. The retry semantics are the ones in section 8.
- **Fan-out.** `WebhookFanoutService` reads domain events after the per-tenant cursor `webhook_fanout.v1` and writes one `webhook_deliveries` row per enabled, matching endpoint (`UNIQUE tenant_id, endpoint_id, domain_event_id`). An endpoint only gets events with `sequence` above its `start_sequence`, taken when it was created; older ones are replayable. With the flag off the cursor moves and no row is written.
- **Order.** Per endpoint only the lowest-sequence `PENDING` row may be attempted. A retry holds later events back; a dead letter on a healthy endpoint releases them.
- **`webhook-id`** is `msg_<delivery id>`: stable for one event and one endpoint across retries, a requeued dead letter and replays.
- **Auto-disable** follows section 8: a dead letter disables the endpoint when nothing was delivered in the last 72 h (`AUTH_FAILURES` for 401/403, else `REPEATED_FAILURES`), and a 410 disables at once (`ENDPOINT_GONE`). `POST /webhook-endpoints/:id/enable` re-enables.
- **Replay.** `POST /webhook-endpoints/:id/replay { fromSequence }` (session, OWNER/ADMIN, flag on) creates missing rows, requeues dead letters and leaves delivered rows alone, for events of the last 30 days, at most 1000 per call (`nextFromSequence`).
- **Disabled endpoints keep queueing.** Fan-out writes `PENDING` rows for every non-revoked matching endpoint; the dispatcher only sends for enabled ones, so events committed while an endpoint is off go out in order after `enable`.
- **Clock.** The runner reads an injectable clock (`WEBHOOK_CLOCK`) at every use, so each attempt signs with its own send time (Standard Webhooks 5 minute tolerance) however long the run takes.
- **Throughput caps per minute and tenant:** fan-out 100 events, dispatch 25 deliveries per endpoint. A tenant above these rates, or a backlog after a long disable, drains at that pace. The runner visits every active tenant once a minute (about 3 queries per tenant); flag-off tenants are visited so their cursor moves.
- **Deliveries list** is keyset-paged on the event sequence (`beforeSequence`, `limit` up to 100, `nextCursor`).
- **Not in this ticket:** the OWNER/ADMIN notification on auto-disable and the 30-day dead-letter purge (N2-4), the endpoint-to-key link and revoke-with-key (H5), and a per-attempt log table (attempts are logged as metadata only).

## Consequences

**Positive**

- Partners and phone agents can request appointments, and a human in the shop decides every one.
- One write pipeline. Public writes, MCP writes and in-app proposals share policy, preview, idempotency and audit; the pipeline gains a key principal instead of a second path.
- Webhooks follow a published standard, so partners can use existing verifier libraries.
- A leaked key cannot write without the flag, cannot exceed its creator's and owner's rights, cannot see other partners' orders, and cannot commit anything without a human.

**Negative**

- PROPOSE-only and no hold mean no instant confirmation, and a requested slot can be gone by approval. The partner tells the end customer "requested, we confirm shortly".
- Write keys stop writing when their owner leaves or loses a site, until an OWNER transfers ownership. This is intended.
- Granting write or order-status scopes needs a member of every active site; in a multi-site tenant that is usually the OWNER.
- The pipeline, the receipt and `AgentProposal` need schema and code changes for the key principal (N2-2b).
- Envelope encryption adds a KEK secret and a decrypt per signing. A short in-memory cache of unwrapped data keys is allowed; the plaintext secret is never cached across requests.
- The sender needs its own DNS resolution and pinned connections instead of a plain HTTP client.

**Operational prerequisites**

- Create the webhook KEK in GSM and mount it on core-api and the delivery worker.
- Record the legal confirmation per tenant (section 10) before a super-admin switches `public_api_write` on.

## Alternatives Considered

| Option | Why not |
|---|---|
| AUTO commit for partner bookings | A partner or model would fill the shop calendar without review. Rejected for v1. |
| Expose `propose_workshop_booking` as is | It needs customer, vehicle and bay ids and accepts parts, prices and loaners. A partner holding only `appointments:write` could not use it and could do too much with it. |
| Use the key owner as `onBehalfOfUserId` | Records a human who did not act and lets the key inherit the owner's site memberships. |
| Separate REST write services next to the MCP pipeline | Two policy, preview and idempotency implementations would drift. |
| Hold the slot for partner requests | Needs the ADR-0041 hold machinery and caps for a channel whose volume is bounded by keys and contracts. Deferred. |
| Hash webhook secrets (bcrypt, scrypt) | The sender must compute HMACs, so it needs the plaintext. Hashing makes signing impossible. |
| Encrypt secrets directly with one app key (as the consent address crypto does) | Rotating that key means re-encrypting every secret, and one key protects all tenants' secrets without per-secret isolation. Envelope encryption rotates the KEK by re-wrapping only. |
| Own signature scheme | Partners would need custom verifier code. Standard Webhooks has libraries. |
| Grant-time check only for write scopes (AUT-874) | A former employee's key could keep writing after their own access is gone. |
| Tenant-wide `order-status:read` and status events | A booking partner would see every order and its timing. |
| Global env flag instead of a per-tenant flag | Legal readiness is per tenant (section 10). |

## References

- [ADR-0026: Tenant API Keys and the Read-Only Public API](2026-10-09-public-api-keys.md)
- [ADR-0041: Online Appointment Booking for End Customers](2026-12-04-online-appointment-booking.md)
- [ADR-0034: Custom Tenant Roles and Permission Catalogue](2026-11-02-custom-tenant-roles.md)
- [ADR-0022: Site Is Request-Scoped Operational Ownership](2026-08-31-site-operational-scope.md)
- [ADR-0015: Audit Tracing and Operational Logging](2026-05-26-audit-tracing-and-operational-logging.md)
- [Agent policy](../02-Feature-Specs/Platform/agent-policy.md), [Dry run](../02-Feature-Specs/Platform/dry-run.md), [MCP server](../02-Feature-Specs/Platform/mcp-server.md), [Pending actions](../02-Feature-Specs/Platform/pending-actions.md)
- [Standard Webhooks specification](https://www.standardwebhooks.com/)
- Code: `apps/core-api/src/public-api/`, `apps/core-api/src/permissions/` (`operation-table.classified.ts`, `permission-resolver.ts`), `apps/core-api/src/agent-policy/`, `apps/core-api/src/agent-proposal/`, `apps/core-api/src/dry-run/`, `apps/core-api/src/domain-event-store/domain-event-store.service.ts`, `apps/core-api/src/mcp/` (`mcp-write-pipeline.types.ts`, `mcp-write-command-idempotency.service.ts`), `apps/core-api/src/workshop/workshop-booking-package.schema.ts`

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | Partner-API: Schreibzugriff und Webhooks |
| Milestone | N2 |
| Issues | [AUT-1145](https://linear.app/auto-core-platform/issue/AUT-1145), [AUT-874](https://linear.app/auto-core-platform/issue/AUT-874) |
