---
title: "Pending Actions"
date: "2026-10-06"
module: "Platform"
status: implemented
tags: [feature-spec, platform, agent]
---

# Pending Actions

Pending actions are simulated, policy-approved operations stored in the existing `AgentProposal` queue. REST and MCP submissions share the typed executor registry. A pending response means the business operation has not been applied.

## Supported actions

| Policy action key | MCP tool | Simulation and apply operation |
| --- | --- | --- |
| `workshop_order.create` | `draft_workshop_order` | Create a scheduled workshop order |
| `inventory.part_reserve` | `reserve_part` | Reserve available inventory for a task line |
| `inventory.part_release` | `release_reservation` | Release an open reservation |
| `workshop_order.propose_line` | `propose_line_item` | Add a part or labor line to a task |
| `workshop_order.add_line` | Existing REST proposal compatibility | Add a line using the legacy proposal payload |
| `customer.create` | `propose_customer_create` | Create a customer master-data record; the proposal checks the tenant for duplicates first |
| `customer.update` | `propose_customer_update` | Update tenant-scoped customer master data; existing REST proposals keep the legacy payload |

The table shows the first actions. The full list is `PendingActionType` in `apps/core-api/src/pending-action-executor/pending-action-executor.types.ts`.

Unknown action keys fail closed. Policy context is built by the executor from the authenticated tenant and active site; request payloads cannot select a tenant or policy tier.

## Queue and lifecycle

- Store the policy action key in `AgentProposal.action_type`, the original operation in `payload_json`, and the simulation result, the `would_change` list, and `provisional: true` in `preview_json`. The preview is not committed, so its created-row ids are provisional until the action is applied.
- `created_by_agent` retains optional MCP provenance. The action log remains authoritative for actor and trace history.
- Successful application ends with `EXECUTED`; existing expiry, rejection, and failure states remain in use.
- Submission and every queue lookup/update include the active `tenant_id`.
- Simulation uses the rollback transaction and side-effect guard. Email, SMS, and GCS writes are not performed during preview.

## REST and MCP behavior

- `POST /api/agent-proposals/submit` accepts an action key and `payload_json`; it resolves the registry, evaluates current policy, simulates eligible `PROPOSE` actions, and stores the pending row.
- `POST /api/agent-proposals/:id/apply` re-evaluates policy and applies one action through the same executor.
- `POST /api/agent-proposals/batch-apply` accepts `{ "ids": ["..."] }`. Each ID is applied independently and the response contains an `applied` or `failed` result for each ID.
- The existing proposal list exposes pending MCP actions in Approvals.
- MCP `PROPOSE` results return `status: "needs_approval"`, `pending_action_id`, `would_change`, and the simulation summary. The `proposal` object sets `provisional: true`, and each `would_change` item carries `provisional`. Agents should continue planning and must not claim the write is complete.
- `AUTO` MCP calls retain the existing execute path. Disabled and `HUMAN_ONLY` actions are refused.
- MCP write tools accept an optional `command_id` (UUID). When set, the server stores a durable `McpWriteCommandReceipt` keyed by `(tenant_id, command_id)` with the on-behalf identity, active site, tool name, argument fingerprint (excluding `command_id`), committed tool result or pending-action id, and original trace id. The receipt is marked `COMPLETED` in the same database transaction as the AUTO write or PROPOSE pending-action insert. A retry with the same key and arguments replays the stored outcome (`replayed: true`) after current authorization checks; the same key with a different tool, arguments, or active site returns `MCP_COMMAND_IDEMPOTENCY_CONFLICT`. Calls without `command_id` keep their previous semantics.
- `POST /api/agent-proposals/submit` accepts optional `command_id` only as metadata in `preview_json.mcp_command_idempotency`; it does not claim an MCP write receipt.

## Authorization and apply safety

OWNER, ADMIN, and SALES (the service advisor) can review and apply proposals. SALES sees its own sites and own submissions, and cannot apply actions its role may not do itself (`403 AGENT_PROPOSAL_ACTION_NOT_PERMITTED`, see agent-supervision.md). TECH, ACCOUNTING and DEMO cannot apply them. A pending action is claimed with a tenant-scoped compare-and-set before execution. The operation and state transition run in the same transaction, so concurrent apply requests dispatch at most once. Batch results remain independent when one ID is invalid, expired, or already claimed.

Workshop-order creation stores its server-resolved submission site in the simulation context. Apply requires that same site to remain the caller's active authorized site, preventing a site switch from changing the simulated destination.

Paperclip and Cloudflare OS informed the design as patterns only. This implementation adds no external dependency and uses no copied code. The Approvals tab can approve several actions at once through the batch API. Left out are proposals with warnings, `HUMAN_ONLY` proposals, those of another site or closed to the user's role, and those whose order can no longer be edited; rejecting works one at a time.

```mermaid
flowchart LR
  Submit[REST or MCP submit] --> Policy[Evaluate current policy]
  Policy -->|PROPOSE| Simulate[Run shared executor in rollback transaction]
  Simulate --> Queue[Store payload and preview in AgentProposal]
  Queue --> Continue[Return needs_approval and pending_action_id]
  Continue --> Apply[Supervisor applies one ID or a batch]
  Apply --> Recheck[Re-evaluate policy and tenant scope]
  Recheck --> Claim[CAS claim PENDING proposal]
  Claim --> Execute[Run shared executor in transaction]
  Execute --> Done[Mark EXECUTED and record audit trace]
```
