---
title: "Partner API: write API and webhooks (developer guide)"
date: "2026-12-10"
module: "Platform"
status: reference
tags: [developer-guide, platform, public-api]
---

# Partner API: write API and webhooks (developer guide)

Short guide for partners and for the team (AUT-1159). Decisions: [ADR-0042](../../01-ADR/2026-12-04-public-api-write-scopes-and-webhooks.md). The `public_api_write` tenant flag is **off by default**; with it off, write routes and webhook delivery are denied and no delivery row is created.

## Auth and scopes

- Send a tenant API key as `Authorization: Bearer acp_live_<keyId>_<secret>`. OWNER or ADMIN create keys in the admin UI.
- A route needs exactly one scope. Write scopes never imply the read scope.

<!-- docs-fixture:scopes -->
| Scope | Allows |
| --- | --- |
| `customers:read` | Read customers |
| `vehicles:read` | Read vehicles |
| `invoices:read` | Read invoices |
| `workshop-orders:read` | Read workshop orders |
| `stock:read` | Read stock |
| `appointments:write` | Request appointments, list free slots |
<!-- /docs-fixture:scopes -->

## Writes: PROPOSE and `dry_run`

- `POST /public/v1/appointments` does not book directly. It stores a proposal (`202`) that staff approve; the platform default tier is PROPOSE.
- Live calls need an `Idempotency-Key` header (UUID). The same key replays the stored result; the same key with another body or site returns `409 MCP_COMMAND_IDEMPOTENCY_CONFLICT`.
- `?dry_run=true` or `X-Dry-Run: true` runs the same checks and counts against the same rate limit, returns a preview (`200`, `dry_run: true`, `would_change`) and writes **nothing**: no order, proposal, receipt, `DomainEvent` or webhook delivery.

## Events

Events are written in the same database transaction as the change. A rolled-back change leaves no event. Payloads carry ids, status and slot only: no names, contact data, addresses or vehicle data.

<!-- docs-fixture:event-types -->
| Type | Sent when | `data.payload` |
| --- | --- | --- |
| `workshop_order.scheduled.v1` | A workshop order is created with a bay window | `{}` |
| `workshop_order.rescheduled.v1` | The bay or window of an order changes | `previous` and `current`: `bay_id`, `start_at`, `end_at` |
| `workshop_order.status_changed.v1` | An order moves to `INTAKE`, `IN_PROGRESS`, `COMPLETED` or `INVOICED` | `from_status`, `to_status` |
| `workshop_order.cancelled.v1` | Staff cancel a `SCHEDULED` or `INTAKE` order before work starts (`POST /api/workshop/orders/:id/cancel`) | `from_status` |
| `workshop_order.ready.v1` | The ready notice of an order is queued | `occurrence_id`, `outbox_id`, `resend` |
| `workshop_estimate.decided.v1` | An estimate decision is recorded | `estimate_version_id`, `decision` |
| `signature_request.status_changed.v1` | A signature request changes status (ids only, no personal data) | `signature_request_id`, `kind`, `from_status`, `to_status` |
| `customer_privacy_declaration.signed.v1` | A signed privacy declaration was written back to the customer (ids only, no names or values) | `signature_request_id`, `customer_id`, `controller_legal_entity_id`, `template_version_id` |
<!-- /docs-fixture:event-types -->

A cancelled order (`CANCELLED`) is final: it sends no `status_changed` event and no later events. An order with started work, an invoice or an open loaner booking cannot be cancelled. Reschedule and cancel events come from staff actions today; there is no public reschedule or cancel route yet.

Not available yet: scope-based filtering per API key. An endpoint receives the event types it subscribes to for the whole tenant.

## Webhooks (Standard Webhooks)

Each request is a `POST` with `webhook-id`, `webhook-timestamp` (Unix seconds) and `webhook-signature` (`v1,<base64 HMAC-SHA256>`). The HMAC covers `<webhook-id>.<webhook-timestamp>.<raw body>` and is keyed with the secret bytes (the base64 part after `whsec_`).

- Verify on the **raw** body, reject a timestamp more than 5 minutes from your clock, and deduplicate on `webhook-id` (stable per event and endpoint, also across retries and replays).
- `sequence` is a string that grows within a tenant but has gaps. Order by it; do not infer lost events from gaps. Delivery order is not guaranteed.
- Answer any `2xx` within 10 seconds. Anything else is retried: 9 attempts within 24 hours (10 s, 1 min, 5 min, 30 min, 2 h, 5 h, 8 h, 8 h), then dead letter.
- Bodies are limited to 256 KiB.

Signed example (fake secret, fixed timestamp):

<!-- docs-fixture:signed-example -->
```text
secret:            whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=
webhook-id:        msg_4f9d2a1c-8b3e-4d70-a6c5-1e0f7b9a3d28
webhook-timestamp: 1792569312
webhook-signature: v1,oPwed+iioL9fRzPHULybg6jy8O5uyRvlgfOM6x6riqI=
body:
{"type":"workshop_order.rescheduled.v1","id":"0b6c1d52-4f1e-4d0a-9a53-5b7d0a1c2e01","sequence":"10452","occurred_at":"2026-10-20T07:55:12.000Z","data":{"entity_id":"7d3f0c9e-2a41-4b8a-8c55-1e9d6b0a4f12","site_id":"3a9e5b17-6c24-4f08-b1d3-9f2e7a8c0d45","schema_version":1,"payload":{"previous":{"bay_id":"5c1a7e90-3b62-4d18-a4f7-2e8b9c0d1a36","start_at":"2026-10-21T08:00:00.000Z","end_at":"2026-10-21T09:00:00.000Z"},"current":{"bay_id":"8e4b2d61-7a93-4c05-9d1e-6f3a0b5c7e28","start_at":"2026-10-22T10:00:00.000Z","end_at":"2026-10-22T11:00:00.000Z"}}}}
```
<!-- /docs-fixture:signed-example -->

Verifier (Node):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(secret, headers, rawBody, nowMs = Date.now()) {
  const id = headers['webhook-id'];
  const ts = headers['webhook-timestamp'];
  if (!id || !/^\d+$/.test(ts ?? '')) return false;
  if (Math.abs(Math.floor(nowMs / 1000) - Number(ts)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest();
  return (headers['webhook-signature'] ?? '').split(' ').some((entry) => {
    const [version, value] = entry.split(',');
    const got = Buffer.from(value ?? '', 'base64');
    return version === 'v1' && got.length === expected.length && timingSafeEqual(got, expected);
  });
}
```

## Secrets and rotation

- The secret is shown once, at create and at rotate. It is never returned again; store it like a password.
- Rotation adds a second secret and gives the old one an expiry (default 24 h, at most 7 days). While both are active, `webhook-signature` holds both signatures separated by a space: accept if any matches. Rotating again while both are active returns `409 WEBHOOK_SECRET_LIMIT_REACHED`. Only `{ "invalidatePreviousSecret": true }` (the UI button that invalidates the old secret now) rotates anyway: the previous secret stops working at once, the latest one gets the grace period.

## Replay by sequence

A new subscriber starts with events committed after its creation. To catch up, OWNER or ADMIN call `POST /api/webhook-endpoints/:id/replay` with `{ "fromSequence": "<last known sequence>" }` (signed-in session, flag on). It creates missing deliveries and requeues dead letters for events of the last 30 days (at most 1000 per call; continue with `nextFromSequence`). Delivered rows stay untouched, and `webhook-id` stays the same, so your deduplication still works. Events arrive in sequence order per endpoint.

## Our side: SSRF and limits

- Targets must be `https` on port 443. The URL form is checked at create and at every send. Private, loopback, link-local, metadata and other reserved addresses are refused after DNS resolution at send time, and the checked address is the one connected to. Redirects are not followed.
- No request or response bodies are stored; each attempt records status, duration and error class.
- Throughput per tenant and minute: fan-out 100 events, dispatch 25 deliveries per endpoint.
