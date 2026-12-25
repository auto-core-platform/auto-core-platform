---
title: "Agent Supervision (AUT-401)"
date: "2026-10-06"
module: "Platform"
status: implemented
tags: [feature-spec, platform, agent]
---

# Agent Supervision (AUT-401)

## Summary

The Agent Supervision feature (AE6) provides a human-in-the-loop review queue for proposed agent actions (`AgentProposal`) and an interactive activity log viewer (`AgentActionLog`). It gives workshop supervisors and service advisors (tenant role `SALES`) oversight over autonomous and proposed operations, ensuring no high-risk or human-only action executes without manual authorization.

## Architecture & Workflows

```
  ┌────────────────┐
  │ Autonomous     │
  │ Agent (LLM)    │
  └───────┬────────┘
          │ Proposes action (tier: PROPOSE)
          ▼
  ┌──────────────────────────────────────────────┐
  │ AgentProposal (status: PENDING)              │
  │ - Payload JSON, optional Preview JSON        │
  │ - 7-day expiration (TTL)                     │
  └───────┬──────────────────────────────────────┘
          │
          │ Supervisor reviews on /agent/supervision
          ▼
   [ Approve / Reject ]
          │
          ├── Reject ──► Status: REJECTED (audit logged, no payload executed)
          │
          └── Approve ─► 1. Check expiration (fails if expired)
                         2. Re-evaluate policy (AgentPolicyService.evaluate)
                            - Refuse if tier became HUMAN_ONLY or limits exceeded
                         3. Atomic CAS lock (status: PENDING -> APPROVED)
                            - Idempotent: concurrent approve executes once
                         4. Record AE2 log with trace ID & approver user ID
                         5. Execute stored payload
                         6. Mark EXECUTED (or FAILED on error)
```

## Data Model (`agent_proposals`)

- **Table**: `agent_proposals`
- **Scoping**: Row-level tenancy with `tenant_id` and composite primary key / foreign key references.
- **Fields**:
  - `id`: UUID primary key.
  - `tenant_id`: UUID tenant reference.
  - `trace_id`: UUID correlation trace identifier (shared with AE2 and ADR-0015 audit logs).
  - `action_type`: String action identifier (e.g. `sales_order.apply_discount`, `workshop_order.add_line`).
  - `tier`: `AgentPolicyTier` enum (`AUTO`, `PROPOSE`, `HUMAN_ONLY`).
  - `status`: `AgentProposalStatus` enum (`PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`, `EXECUTED`, `FAILED`).
  - `payload_json`: Stored action arguments and context.
  - `preview_json`: Optional dry-run diff preview (AE3 integration).
  - `decided_by`: User ID of approving/rejecting supervisor. Responses also carry `decided_by_name` (first and last name) and `decided_by_email`, resolved from the user record for tenant members only. The UI shows the name, then the email, and keeps the raw ID under "Show details".
  - `decided_at`: Timestamp of decision.
  - `reason`: Optional rejection reason.
  - `expires_at`: Expiration timestamp (default: 7 days from creation).

## API Endpoints (`/api/agent-proposals`)

Authorization (AUT-2792): `OWNER`, `ADMIN` and `SALES` (the service advisor). There is no `ADVISOR` tenant role (`TenantMemberRole`: `OWNER`, `ADMIN`, `TECH`, `SALES`, `DEMO`, `ACCOUNTING`). `TECH`, `ACCOUNTING` and `DEMO` get `403 FORBIDDEN_PERMISSION`.

Decision (19.12.2026): service advisors see proposals and approve or reject them. Rules for `SALES`:

- **Scope:** `OWNER` and `ADMIN` see every proposal of the tenant. `SALES` sees proposals of its authorized sites (order site or simulation site), tenant-wide actions without a site binding (customer, vehicle changes), and every proposal it submitted itself (matched by `trace_id` in the agent action log), including its decided state. Other proposals answer `404` on detail and on approve/reject, and are missing from the list. Every query stays `tenant_id`-scoped.
- **No extra rights:** an approval never extends rights. What `SALES` may not do in the target module, `SALES` cannot trigger by approving. Today these are the pending actions `decision.import_row_match` and `decision.document_sort` (bank import and document sorting). The card stays visible, `approval_blocked_code` is `AGENT_PROPOSAL_ACTION_NOT_PERMITTED`, the UI shows the hint "Not approvable with your role" with Approve disabled, and `POST …/approve`, `…/apply` and `batch-apply` answer `403 AGENT_PROPOSAL_ACTION_NOT_PERMITTED` (batch reports it as `error_code` per ID). Rejecting stays possible.
- **Not for SALES:** `POST /api/agent-proposals` (seeding), the Activity tab (`agent.action.read`) and the Decision shadow tab (`decision_shadow_log.read`) stay `OWNER`/`ADMIN`. The tabs are hidden for `SALES`.

Permission matrix (`agent.supervision.read`, `agent.proposal.read`, `.approve`, `.apply`, `.reject`; generated into `role-permissions.generated.json`): `OWNER`, `ADMIN`, `SALES` yes. `TECH`, `ACCOUNTING`, `DEMO` no. `agent.proposal.create`, `agent.action.read`, `decision_shadow_log.read`: `OWNER`, `ADMIN` only. `GET /api/agent-supervision/triage` follows `agent.supervision.read`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/agent-proposals` | Lists proposals for tenant, newest first. Supports `status`, `q`, `created_from`, `created_to`, `limit` and `cursor` query parameters; returns `next_cursor` and, on the first page, `total`. |
| `POST` | `/api/agent-proposals/:id/approve` | Re-evaluates policy rules, executes payload with atomic CAS idempotency lock, records approver and trace ID. |
| `POST` | `/api/agent-proposals/:id/reject` | Marks proposal `REJECTED` with optional reason and audit logs the rejection. Executes no payload. |
| `POST` | `/api/agent-proposals/:id/complete-manually` | Closes a pending `HUMAN_ONLY` proposal as done by the caller: status `EXECUTED`, `decided_by`, `decided_at`, agent action log entry. Executes no payload; repeating it changes nothing. Permission `agent.proposal.apply`, same `SALES` scope as approve. Other tiers answer `422`, rejected or failed proposals `409`. |
| `POST` | `/api/agent-proposals` | Creates proposal (for agent workers and test seeding). |

Refused decisions (`approve`, `apply`, `reject`; `batch-apply` reports the code as `error_code` per ID):

| Status | Code | When |
|---|---|---|
| `422` | `AGENT_PROPOSAL_EXPIRED` | The proposal is past its deadline. |
| `409` | `AGENT_PROPOSAL_ALREADY_DECIDED` | Another person already decided it, or its status does not allow the decision. |
| `422` | `AGENT_PROPOSAL_MANUAL_ONLY` | `HUMAN_ONLY` tier or exceeded policy limits (approval). |
| `400` | `AGENT_PROPOSAL_NOT_EXECUTABLE` | No automatic execution exists for the action type (approval). |

## Safety Invariants

1. **Policy Re-Evaluation at Approval Time**:
   - A proposal created when a policy was lenient may not execute if the policy was tightened before approval.
   - Approval re-runs `AgentPolicyService.evaluate(...)` against current tenant and platform rules.
   - If the action evaluates to `HUMAN_ONLY` or monetary limits are exceeded, approval answers `422 AGENT_PROPOSAL_MANUAL_ONLY` and refuses execution.
2. **Atomic Idempotency Guard (Double-Approve Protection)**:
   - Uses Prisma atomic `updateMany({ where: { id, tenant_id, status: 'PENDING' } })`.
   - If two supervisors click Approve concurrently, exactly one succeeds in claiming the proposal. The payload is never dispatched twice. A second person gets `409 AGENT_PROPOSAL_ALREADY_DECIDED`; a repeat by the same person (double click, retry) stays `200` with the decided proposal. The same applies to a second reject.
3. **Audit Trail & Trace Propagation**:
   - Logs decision maker and trace ID into `AgentActionLog` with actor type `USER` and `onBehalfOfUserId`.
   - Sub-operations link their ADR-0015 audit log entries via `request_id = trace_id`.

## Supervision Screen UI (`/agent/supervision`)

Accessible in `apps/core-web` under route `/agent/supervision`, gated by runtime flag `VITE_FEATURE_AGENT_SUPERVISION`.

### Key UI Features:
- **Safety Notice (behind info icon)**: The header subtitle's compact line is paired with an accessible 44px info icon (button with `aria-label`, DE and EN) that reveals the safety text: agent supervision is active and `HUMAN_ONLY` operations must be conducted manually. (AUT-844 replaced the persistent banner with this compact pattern.)
- **Approvals Tab**:
  - Displays pending proposal cards with formatted actions, agent names, creation times, target entity references, and EUR currency amounts. The agent name is the one the agent registered (for example `mcp:<client>`), the same name the matching Activity row shows. It falls back to the agent ID in the payload, then to the generic word `agent`.
  - Decided proposals (visible under "Show all statuses") show `Decided by` with the person's name or email.
  - Expandable JSON details panel for dry-run preview diffs and payload arguments.
  - **Critical Safety Guard**: Actions with tier `HUMAN_ONLY` do not render an Approve button; instead, while pending they offer a link to the record (draft invoice, order, sales order, vehicle or customer) and "Mark as done" (AUT-2797). A card marked done shows "Done manually by … on …".
  - Reject opens a modal dialog allowing an optional rejection reason.
  - **Preview warnings** (`warnings`, field `diff[].warning`, customer `duplicate_candidates`): a pending card shows them in a yellow box above the buttons, the approve button reads "Apply anyway" and asks for confirmation (button and Cmd+K alike). Bulk approval leaves these proposals out and names them. Mileage is shown as `35.120 km` (DE).
  - A successful Approve shows the toast "Proposal approved"; a successful reject shows "Proposal rejected". A failed Approve or reject shows the error toast only.
- **Activity Tab**:
  - Displays historic agent actions from `GET /api/agent-actions`.
  - Filterable by status (`ALL`, `EXECUTED`, `FAILED`), tier (`ALL`, `AUTO`, `PROPOSE`, `HUMAN_ONLY`), and agent search.
  - `Decided by` column shows the person's name, then their email, and the raw user ID under "Show details". The API returns `onBehalfOfUserName` and `onBehalfOfUserEmail` on each log row (tenant members only).
  - Trace ID is a real interactive button opening `TraceAuditDetailDialog`.
- **Trace Audit & Correlation Dialog**:
  - Shows all action steps in the trace.
  - Displays correlated ADR-0015 system audit log records (entity mutations, timestamps, actors).
- **Accessibility & Compliance**:
  - Interactive rows and actions use real `<button>` or `<a>` elements.
  - Meets WCAG 2 AA minimum contrast ratios (e.g. amber-800 on white, emerald-700 on white).
  - Verified clean axe accessibility scan (`expectNoCriticalA11yViolations`).
- **Bilingual DE/EN Support**:
  - Language toggle switches all copy, including the safety notice behind the header info icon, table headers, status badges, buttons, and dialogs between German and English.

## Confidentiality Note

In accordance with project confidentiality guidelines, the pilot customer's real name is never committed in code, tests, documentation, or commit messages. All references use "pilot customer".
