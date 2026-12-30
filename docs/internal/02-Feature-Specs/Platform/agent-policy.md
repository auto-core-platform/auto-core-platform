---
title: "Agent policy (AUT-393)"
date: "2026-10-03"
module: "Platform"
status: implemented
tags: [feature-spec, platform, agent]
---

# Agent policy (AUT-393)

Deterministic autonomy tiers for future agent actions. The policy evaluator is the final authority: model suggestions may only make outcomes stricter, never looser.

## Tiers

| Tier | Meaning | Examples |
| --- | --- | --- |
| `AUTO` | Agent may execute alone; reversible, low risk, logged | Read workshop order, add line under threshold, reserve part |
| `PROPOSE` | Agent prepares; human one-click approval | Discounts, customer-facing messages, import apply |
| `HUMAN_ONLY` | Agents must not execute | Invoice finalize, credit notes, tax/VAT wording, accounting export, deletions, role/consent changes |

## Rules storage

- **Platform defaults** (`tenant_id` null) are seeded in migrations.
- **Tenant overrides** create a new `version` per `action_type` and may only set a tier **at least as strict** as the platform default (enforced in API and DB trigger).
- **Conditions** (`conditions_json`): `amount_max` (EUR), `customer_facing`, `reversible`, `affects_legal_document`. Customer-facing actions or amounts above `amount_max` escalate to at least `PROPOSE`, as does an amount that cannot be calculated (purchase order drafts compare the net total of the draft).

## Hard floors

Regardless of table content, actions in these categories evaluate to `HUMAN_ONLY`: invoice finalize, credit note, tax/VAT wording, accounting export, deletion, user/role changes, consent changes. Unknown action types fail closed to `HUMAN_ONLY`.

## API (OWNER/ADMIN)

- `GET /api/agent-policy/rules` — effective rules for the tenant
- `PUT /api/agent-policy/rules/:actionType` — new tenant rule version (audited)
- `POST /api/agent-policy/evaluate` — dry-run evaluation

## Settings page (AUT-2804)

`/settings/assistant` ("Was darf der Assistent?" / "What may the assistant do?"), OWNER/ADMIN, linked from Agent supervision.

- One row per action with a plain name and the choice **Off** (`enabled: false`) or **Propose only** (`tier: PROPOSE`, `enabled: true`). Stored conditions are sent back unchanged.
- A rule that is enabled with `AUTO` shows "runs without approval" until one of the two choices is saved; the page cannot set `AUTO`.
- Hard-floor actions are listed as **Manual only** without a switch (`manual_only` in the rule response).
- Not listed, because a switch would not do what the page says:
  - No assistant path asks for `workshop_order.read`, `document.sort`, `import.apply` or `sales_order.apply_discount`.
  - `workshop_order.mechanic_finding` comes from the mechanic's tablet. Submitting does not evaluate the policy, so off would only block approval. The assistant's own tool uses `workshop_order.propose_mechanic_finding`, which is listed.
  - `workshop_order.add_line` is kept for REST compatibility. An automatic submission is refused, so it never runs without approval.
- Every change is in the audit log with the rule's tier, enabled state and version.
