---
title: "ADR-0041: Online Appointment Booking for End Customers"
date: "2026-12-04"
status: proposed
deciders: "Product Owner (Dejan Dosenovic); Legal reviews §9"
linear-issue: "https://linear.app/auto-core-platform/issue/AUT-1144"
linear-project: "Online-Terminbuchung für Endkunden"
tags:
  - adr
  - workshop
  - planner
  - public-surface
  - dsgvo
---

# ADR-0041: Online Appointment Booking for End Customers

## Status

**Proposed — 2026-12-04.** Contract for the N1 tickets: [AUT-1147](https://linear.app/auto-core-platform/issue/AUT-1147) (N1-2a), [AUT-1150](https://linear.app/auto-core-platform/issue/AUT-1150) (N1-2b), [AUT-1151](https://linear.app/auto-core-platform/issue/AUT-1151) (N1-3a), [AUT-1153](https://linear.app/auto-core-platform/issue/AUT-1153) (N1-3b), [AUT-1154](https://linear.app/auto-core-platform/issue/AUT-1154) (N1-4), [AUT-1155](https://linear.app/auto-core-platform/issue/AUT-1155) (N1-5). Engineering may build behind the flag once this ADR is accepted. **Turning the flag on for a real tenant** additionally needs Legal's answers to the open questions in §9.6.

§9 is research, not legal advice. Legal reviews it.

## Context

Competitors offer online booking in their base tariff. ACP already has the planner calendar (ADR-0019), a slot engine (`findWorkshopSlots` in `workshop-planner.slots.ts`, exposed as `WorkshopPlannerService.listAvailableSlots`) and a bay-lock booking guard (`WorkshopScheduleService.assertCanBook` / `assertBayFree`). It has no appointment types, no public booking form and no accept flow.

The public surface follows the pattern of the public estimate approval (ADR-0025 §7): narrow unauthenticated routes, generic 404, throttling, `noindex`, no tenant data beyond what the page needs. Notifications go through the `NotificationOutbox` (ADR-0025 §6). Site scope follows ADR-0022, tenant isolation ADR-0013, status guards ADR-0011.

## Decision drivers

- A booking comes from real planner capacity, never from a separate calendar.
- An online request never becomes a workshop order without a human accepting it.
- Anonymous traffic must not be able to block capacity or enumerate other customers.
- Default off. A tenant that does nothing sees no change.
- Minimal personal data, transactional email only, no marketing.

## Decision

### 1. Feature flag `online_booking`

- Flag name: **`online_booking`**. Stored per tenant as `Tenant.online_booking_enabled Boolean @default(false)` (same pattern as `custom_fields_enabled`). **Default: off.**
- Only tenant admins can change it, in Settings → Workshop → Online booking. The switch itself stays visible to admins when off; nothing else of the feature does.
- Enabling requires per-site configuration (§3) with a privacy-notice URL (§9.1). The API rejects enabling a site without it.

**Flag off (testable requirements for N1-2a / N1-4):**

| # | When the flag is off | Then |
|---|---|---|
| F1 | `GET /book/<slug>` in core-web | renders the generic not-found page, same as an unknown slug |
| F2 | any `/api/public/online-booking/:slug/**` endpoint | `404` with the same body as an unknown slug; no hint that the slug exists or that booking is disabled |
| F3 | staff UI | no booking-request inbox, no navigation entry, no planner layer for requests, no Cmd+K booking-request actions |
| F4 | switching it off while requests are open | in the same transaction, every `PENDING_VERIFICATION` and `HELD` request of the tenant becomes `EXPIRED` and releases its hold; `HELD` ones get the rejection email (§7) |
| F5 | switching it back on | old requests stay expired; nothing is restored |

**Also 404 (same body):** unknown slug, site without online-booking settings, site not published, inactive site, inactive tenant.

### 2. `WorkshopAppointmentType`

Tenant-wide catalogue (no `site_id`; ADR-0022 tenant-wide master data).

| Field | Rule |
|---|---|
| `id`, `tenant_id` | UUID, tenant-scoped |
| `name` | tenant-entered text in the tenant's default locale (data, not i18n) |
| `default_duration_minutes` | > 0, ≤ 600; rounded **up** to the site's `slot_minutes` when used |
| `is_online_bookable` | default `false`; only these appear on the public page |
| `is_active`, `sort_order` | standard |
| `createdAt`, `updatedAt` | standard |

Seeded defaults (created when the flag is first enabled, editable, all `is_online_bookable = true`):

| Seed key | Default name (de / en) | Duration |
|---|---|---|
| `service` | Service / Service | 120 min |
| `inspection_57a` | §57a-Begutachtung / §57a inspection | 60 min |
| `tyre_change` | Reifenwechsel / Tyre change | 30 min |
| `diagnosis` | Fehlerdiagnose / Diagnosis | 60 min |
| `other` | Sonstiges / Other | 60 min |

The seed name uses the tenant's `default_locale`; the labels above go into `locales/{de,en}` for the seed only. Staff can also pick an appointment type when booking in the planner (optional field on `WorkshopOrder.appointment_type_id`, nullable, expand-only).

Restricting a type to specific bays is out of scope for v1 (all active bays of the site are candidates).

### 3. Per-site settings and public path

`WorkshopOnlineBookingSettings` (one row per site, `tenant_id` + `site_id`):

| Field | Default | Meaning |
|---|---|---|
| `public_slug` | — | globally unique, `[a-z0-9-]{3,48}`, not the tenant slug; the `<slug>` in `/book/<slug>` |
| `is_published` | `false` | site participates when the tenant flag is on |
| `daily_online_cap` | `4` | max online bookings (`HELD` + `ACCEPTED` from online) per local calendar day at this site |
| `online_share_percent` | `50` | max share (1–100) of the day's bookable bay-minutes that online bookings may occupy |
| `hold_ttl_hours` | `24` | lifetime of a verified hold (2–72) |
| `min_lead_hours` | `24` | earliest offered slot start relative to now |
| `max_days_ahead` | `42` | booking horizon |
| `privacy_notice_url` | — | required to publish (§9.1) |
| `intro_text` | `null` | optional short text shown on the page |

Public paths:

- Frontend: `/book/<slug>`, outside `AuthProvider`, public and unauthenticated. **Cmd+K parity does not apply** to this page (no staff session); this ADR records the exemption.
- API, all under `/api/public/online-booking/:slug`:
  - `GET /` — site profile: workshop display name, address, opening hours, online-bookable appointment types, `privacy_notice_url`, ALTCHA challenge endpoint.
  - `GET /slots?appointmentTypeId&from&to` — free start/end times only (§6.4).
  - `GET /altcha-challenge` — proof-of-work challenge.
  - `POST /requests` — create request (§4).
  - `POST /requests/:requestId/verify` — submit OTP (§4).
- The slug resolves server-side to `{ tenantId, siteId }` through one narrow lookup (ADR-0025 §7 pattern, `system-prisma-allowlist`). The public controllers then call planner and booking services with **explicit** `{ tenantId, siteId }` (N1-2b refactor of `listAvailableSlots` and the booking guard); they never fall back to an ambient tenant or site context, and never take `tenantId` or `siteId` from the request.
- Response headers as for the estimate approval page: `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`.

### 4. Request lifecycle, email/OTP and ALTCHA

New tenant- and site-scoped model `WorkshopBookingRequest` with status:

```
PENDING_VERIFICATION ──verify──▶ HELD ──accept──▶ ACCEPTED (→ WorkshopOrder SCHEDULED)
        │                         │──reject──▶ REJECTED
        └──TTL──▶ EXPIRED         └──TTL / flag off──▶ EXPIRED
```

1. **Submit** (`POST /requests`): body carries the ALTCHA solution, appointment type, chosen slot start, and the fields of §9.4. The server verifies the ALTCHA payload (self-hosted, HMAC-signed challenge, single use, 5-minute validity), checks the per-email/plate limit (§6.3), stores the request as `PENDING_VERIFICATION` and enqueues an OTP email. **No capacity is reserved at this step.** Response: `202` with `requestId`; the same response whether or not the email is known.
2. **OTP:** 6 digits, CSPRNG, stored as a hash, valid **10 minutes**, max **5** attempts, then the request is `EXPIRED`. Resend at most 3 times per request, at most once per 60 s. An unverified request expires 15 minutes after submit.
3. **Verify** (`POST /requests/:id/verify`): runs the transactional booking path (§5). On success the request becomes `HELD` with `bay_id`, `scheduled_start_at`, `scheduled_end_at`, `hold_expires_at = min(now + hold_ttl_hours, slot start)`. If the slot is gone: `409 ONLINE_BOOKING_SLOT_TAKEN` and the request stays `PENDING_VERIFICATION`; the customer picks another slot and repeats `verify` with that slot and the same code while the code is valid (attempt cap still applies).
4. **Accept** (staff, §7): `HELD` → `ACCEPTED`, creates the `WorkshopOrder`.
5. **Reject** (staff): `HELD` → `REJECTED` with a reason from a fixed list (`NO_CAPACITY`, `SERVICE_NOT_OFFERED`, `CONTACT_US`, `OTHER`); no free text goes to the customer.
6. **Expiry cron:** Cloud Scheduler job (OIDC, `cron-invoker-oidc.guard`) every 5 minutes sets `EXPIRED` on `PENDING_VERIFICATION` past 15 minutes and on `HELD` past `hold_expires_at`, using guarded `updateMany` (ADR-0011). `HELD` → `EXPIRED` enqueues the rejection email with reason `EXPIRED`. Correctness does not depend on the cron: every capacity query treats a hold with `hold_expires_at <= now` as free (§6.1).

All transitions are atomic status guards (`updateMany where { id, tenant_id, site_id, status }`); a count of 0 is a 409.

Rate limits (in-process fixed window, like the estimate approval limiter): per IP on `POST /requests` (10/h) and `verify` (20/h), per slug on `POST /requests` (60/h), per request on `verify` (the OTP attempt cap). IP addresses are not persisted on the request row.

### 5. Transactional booking path (verify and accept)

One `prisma.$transaction`, lock order fixed to avoid deadlocks:

1. Recheck flag on, site published, tenant and site active.
2. **Lock the site row** (guarded `updateMany` on `Site`) — serialises cap and share counting per site.
3. **Lock the bay row** (existing `assertCanBook` pattern: `updateMany` on `Bay where { id, tenant_id, site_id, is_active }`).
4. Check daily cap, online share and per-email/plate limit (§6) inside the transaction.
5. `assertBayFree` including holds (§6.1), excluding the request itself on accept.
6. Write the status change; on accept also create the `WorkshopOrder`; enqueue the outbox row in the same transaction.

The bay is chosen server-side: the first bay (by `sort_order`, then name) that is free for the requested window. The customer never picks or sees a bay.

### 6. Capacity rules

1. **Verified holds occupy the bay.** `assertBayFree` and `findWorkshopSlots` treat every `WorkshopBookingRequest` with `status = HELD AND hold_expires_at > now` as an occupying window on its bay, for staff bookings and public slots alike. `PENDING_VERIFICATION` requests never occupy. A staff booking that collides with a hold fails with the existing bay-conflict error, and the conflict names the hold as an online request (staff-only text). The planner shows holds as a separate "online request" layer.
2. **Per-site daily cap:** count of `HELD` (unexpired) + `ACCEPTED` online requests whose slot starts on that local day (site timezone) must stay below `daily_online_cap`.
3. **Pending limit per person:** at most **two** open requests (`PENDING_VERIFICATION` or unexpired `HELD`) per site per normalised email (trimmed, lowercased) **or** per normalised plate (uppercase, no spaces or hyphens). Exceeding it: `429 ONLINE_BOOKING_LIMIT_REACHED`, generic message.
4. **Online share:** minutes of `HELD` + `ACCEPTED` online bookings on a local day, plus the new duration, must stay ≤ `online_share_percent` × the day's bookable bay-minutes (active bays × effective opening hours from `effectiveHours`, holidays applied).
5. **Public slot list** offers only start times where 1–4 all hold, within `[now + min_lead_hours, today + max_days_ahead]`, duration = type duration rounded up to `slot_minutes`.

Cap and share count only online bookings; staff bookings are unaffected except by rule 1.

### 7. Accept and reject (staff)

- Staff inbox lists `HELD` requests for the active site (ADR-0022). Accept and reject are registry actions `bookingRequest.accept` / `bookingRequest.reject`, reachable via Cmd+K, gated to roles that may book in the planner. Mutations are `server-confirmed` (capacity is decided by the server).
- **Accept:** staff links the request to an existing customer and vehicle or creates new ones. The UI may suggest matches by exact email or normalised plate **within the tenant, staff-only**; there is no automatic merge. Staff may change bay or time before accepting; the normal planner guard applies and the confirmation email states the final time. Accept creates a `SCHEDULED` `WorkshopOrder` with `appointment_type_id` and the same `intake_channel` as a phone booking (open point L6), and stores `workshop_order_id` on the request.
- **Reject:** fixed reason (§4.5), rejection email.
- Realtime: `WorkshopBookingRequest` is added to `dashboard-entity-map.ts` so the inbox and planner refresh (ADR-0001).
- Deletion: booking requests are not deletable by users; retention (§9.3) anonymises them. N1-3a adds the entity to `docs/deletion-policy.md`.

### 8. Email (no SMS in v1)

Three transactional templates through `NotificationOutbox` with `message_class = TRANSACTIONAL`, de and en, language from the page language at submit:

| Event | When | Content |
|---|---|---|
| `ONLINE_BOOKING_OTP` | submit, resend | code, validity, workshop name; nothing else |
| `ONLINE_BOOKING_ACCEPTED` | accept | date, time, appointment type, workshop address and phone, how to cancel (call or reply), privacy-notice link |
| `ONLINE_BOOKING_REJECTED` | reject, hold expiry, flag off | neutral text per reason, workshop phone, privacy-notice link |

No "request received" email: the page confirms receipt after OTP. No advertising, upsell, review requests or tracking pixels in any of them. No calendar attachment in v1.

New API error codes (`ONLINE_BOOKING_SLOT_TAKEN`, `ONLINE_BOOKING_LIMIT_REACHED`, `ONLINE_BOOKING_OTP_INVALID`, `ONLINE_BOOKING_OTP_EXPIRED`, `ONLINE_BOOKING_CAPTCHA_INVALID`, `ONLINE_BOOKING_PRIVACY_NOTICE_REQUIRED`) go into `client-safe-http-error-codes` in the ticket that introduces them.

### 9. Legal points (research, not legal advice; Legal reviews)

Roles as we understand them: the **workshop (tenant) is the controller** for booking data; **ACP acts as processor** under the existing data processing agreement (Art 28 DSGVO); the email provider is a sub-processor (ADR-0025 §6, AUT-362).

#### 9.1 GDPR notice (Art 13 DSGVO)

- The booking page shows, **before the submit button and without scrolling past the form fields**, a short notice: controller = workshop name and address, purpose = handle the appointment request, legal basis, retention, link to the workshop's full privacy notice (`privacy_notice_url`, required to publish).
- The workshop is responsible for the content of its privacy notice; ACP provides a template paragraph covering online booking (to be drafted with Legal).
- No checkbox "I have read the privacy notice": information is given, not consented to.

#### 9.2 Legal basis and consent

- **Booking:** Art 6(1)(b) DSGVO — steps taken at the data subject's request before entering into a contract. No consent checkbox for the booking itself.
- **Abuse protection (ALTCHA, rate limits, OTP):** Art 6(1)(f) DSGVO, legitimate interest in preventing abuse. ALTCHA is self-hosted proof-of-work: no third-party request, no cookies, no fingerprinting.
- **Cookies / storage:** the page sets no non-essential cookies and no tracking; only what is strictly necessary for the form (§ 165 Abs 3 TKG 2021). Therefore no consent banner on `/book/<slug>`.
- **Marketing: omitted in v1.** No marketing checkbox, nothing pre-ticked, and submitting a booking implies no marketing consent. Any later marketing opt-in must be separate, unticked, not a condition of booking (Art 7(4) DSGVO) and comply with § 174 TKG 2021; it belongs to the consent ledger of AUT-374, not to this feature.

#### 9.3 Retention of booking requests (proposed defaults; Legal confirms)

| Request state | Personal data kept | Then |
|---|---|---|
| `PENDING_VERIFICATION` → `EXPIRED` (never verified) | 7 days after expiry | hard delete |
| `REJECTED` / `EXPIRED` after verification | 90 days after the final status | anonymise (keep date, type, status, reason; drop name, email, phone, plate, message) |
| `ACCEPTED` | the data now lives in customer, vehicle and order, under their retention | request row anonymised 90 days after accept, keeping `workshop_order_id` |
| OTP hash | until verify or expiry | delete |
| Outbox body | per ADR-0025 §10 (body purged after 90 days) | — |

A daily job (same cron mechanism as §4.6) applies this. Data-subject requests go to the workshop as controller; staff can anonymise a single request on demand.

#### 9.4 Minimal fields

Required: name, email, licence plate, appointment type, slot. Optional: phone, make/model, a message (max 500 characters). Not collected: address, date of birth, VIN, mileage, payment data. Make/model and the message are free text; the form does not ask for anything else.

#### 9.5 No third-party data on the public page

- The slot list returns start and end times only. It never returns bay ids, bay names, order numbers, customer names, plates, vehicle data, mechanic names or the reason a time is unavailable.
- Error responses never reveal whether an email or plate already has a booking beyond the generic limit message.
- The site profile contains only the workshop's own business data.

#### 9.6 Open questions for Legal

- **L1** Controller/processor split as described: correct? Does the existing processing agreement cover public booking, or does it need an addendum?
- **L2** Retention periods in §9.3: acceptable, or should rejected/expired data go sooner?
- **L3** Wording of the inline Art 13 notice (de-AT and en) and the template paragraph for the workshop's privacy notice.
- **L4** Is the confirmation of an appointment a contract (FAGG distance contract) or only an appointment, with the repair contract concluded at drop-off? Page and email wording must say that no price or repair is agreed online.
- **L5** Accessibility: does the Barrierefreiheitsgesetz (BaFG) apply to a workshop's booking page, and does the micro-enterprise exemption cover most tenants? We build to WCAG 2.1 AA regardless.
- **L6** Does an accepted online booking change `intake_channel` handling under ADR-0025 §7 when the customer never comes in before work starts?
- **L7** Is the OTP email acceptable as a transactional message without prior consent (we assume yes, Art 6(1)(b))?
- **L8** Imprint (ECG § 5 / MedienG § 25): link the workshop's imprint on the page as well?

### 10. Out of scope (v1)

- SMS, WhatsApp, a customer app, push notifications to customers (SMS is [AUT-372](https://linear.app/auto-core-platform/issue/AUT-372); the rest N2).
- A public partner **write** API (ADR-0026 stays read-only).
- Customer self-cancel or reschedule links (customer calls or replies to the email).
- Payments, deposits, prices or estimates on the booking page.
- Marketing consent of any kind; review or satisfaction mails.
- Mechanic assignment, bay restrictions per appointment type, multi-day appointments, loaner booking.
- Calendar (ICS) attachments; embedding widget for third-party sites.

## Consequences

- `assertBayFree` and the slot engine gain a second occupancy source (holds). Every caller sees holds, which is intended; holds expire by time even without the cron.
- Planner and slot code must accept explicit `{ tenantId, siteId }` (N1-2b) instead of only request context.
- A new unauthenticated surface. It reuses the estimate-approval hardening, but in-process rate limits are per instance (accepted, as in ADR-0025).
- Online capacity is bounded twice (count cap and share), so staff keep capacity for walk-ins and phone bookings.

## Ticket scenarios

| Scenario (AUT-1144) | Where this ADR states it |
|---|---|
| 1. Flag, 404 when off, hold/accept semantics, capacity limits named | §1, §4, §5, §6 |
| 2. GDPR notice, consent without bundled marketing, retention as explicit sections with open questions | §9.1, §9.2, §9.3, §9.6 |
| 3. Flag default off; off hides UI and 404s `/book/<slug>` and public endpoints | §1 table F1–F5 |

## Related

- ADR-0001 realtime, ADR-0011 status guards, ADR-0013 tenancy, ADR-0019 planner calendar, ADR-0022 site scope, ADR-0025 notifications and public approval route, ADR-0026 public API (read-only).
