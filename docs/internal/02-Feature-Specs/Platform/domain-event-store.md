---
title: "Domain event store (AUT-536)"
date: "2026-10-15"
module: "Platform"
status: implemented
tags: [feature-spec, platform, agent]
---

# Domain event store (AUT-536)

Transactional occurrence log for agent orchestration. Not a replacement for the notification outbox or dashboard WebSocket realtime. Domain events are **not** pushed on the dashboard WebSocket allowlist; agents consume them via `GET /api/agent/domain-events` (poll/resume with cursor).

## Event types (v1)

| `event_type` | When written | `entity_id` | Payload |
| --- | --- | --- | --- |
| `workshop_order.scheduled.v1` | Workshop order created with `SCHEDULED` status and a bay window | Workshop order id | Empty object |
| `workshop_order.rescheduled.v1` | Bay or window of an order changed (AUT-1159) | Workshop order id | `previous` / `current` slot: `bay_id`, `start_at`, `end_at` |
| `workshop_order.status_changed.v1` | Order moved to `INTAKE`, `IN_PROGRESS`, `COMPLETED` or `INVOICED` (AUT-1159) | Workshop order id | `from_status`, `to_status` |
| `workshop_order.cancelled.v1` | `SCHEDULED` or `INTAKE` order cancelled before work started (AUT-1159) | Workshop order id | `from_status` |
| `workshop_order.ready.v1` | Customer message "order is ready" queued in the outbox, also for a resend | Workshop order id | `occurrence_id`, `outbox_id` (nullable), `resend` |
| `workshop_estimate.decided.v1` | Estimate approval evidence committed (public link or advisor) | Workshop order id | `estimate_version_id`, `decision` (`APPROVED` / `DECLINED`) |
| `signature_request.status_changed.v1` | Signature request changed status (AUT-2730, ADR-0049 §8.4) | Signature request id | `signature_request_id`, `kind`, `from_status`, `to_status` |
| `customer_privacy_declaration.signed.v1` | Signed privacy declaration written back to the customer (AUT-2734, ADR-0049 §8.4) | Customer id | `signature_request_id`, `customer_id`, `controller_legal_entity_id`, `template_version_id` (no names, no values) |

Envelope fields on every row: `event_id`, `event_type`, `schema_version`, `tenant_id`, `site_id`, `entity_id`, `occurred_at`, `trace_id`, plus monotonic `sequence` for feed ordering.

Public KVA approval tokens never appear in events or logs. For link approvals, `site_id` comes from the estimate document (`workshop_estimates.site_id`), not the advisor site switcher.

Partner-facing description: [partner API and webhooks guide](partner-api-webhooks-developer-guide.md).

## Feed

- `GET /api/agent/domain-events` — OWNER/ADMIN only; sites filtered to active authorized memberships.
- Pagination: `pageSize` (max 25), opaque `cursor` from `meta.next_cursor` (cursor version 1: `{ v, seq, id }`).
- Invalid or foreign-tenant cursors return `400` without exposing other tenants' data or counts.

## Retention and purge

Append-only at the API layer. Tenant purge deletes `domain_events` with the tenant. See `docs/deletion-policy.md` (AUT-536 section).
