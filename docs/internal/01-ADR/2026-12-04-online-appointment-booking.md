---
title: "ADR-0041: Online Appointment Booking for End Customers"
date: "2026-12-04"
status: accepted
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

**Accepted — 2026-12-04** (Product Owner). Contract for the N1 tickets: [AUT-1147](https://linear.app/auto-core-platform/issue/AUT-1147) (N1-2a), [AUT-1150](https://linear.app/auto-core-platform/issue/AUT-1150) (N1-2b), [AUT-1151](https://linear.app/auto-core-platform/issue/AUT-1151) (N1-3a), [AUT-1153](https://linear.app/auto-core-platform/issue/AUT-1153) (N1-3b), [AUT-1154](https://linear.app/auto-core-platform/issue/AUT-1154) (N1-4), [AUT-1155](https://linear.app/auto-core-platform/issue/AUT-1155) (N1-5). Engineering may build behind the flag. **Turning the flag on for a real tenant** additionally needs Legal's answers to the open questions in §9.6.

§9 is research, not legal advice. Legal reviews it.

**Amended by [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md)** (§1, §2): appointment-type management and the default seed are also available when `public_api_write` is on and `online_booking` is off. Partner appointment requests through the public API are pending actions, not `WorkshopBookingRequest`s, and do not count against the online caps in §6. The partner write API that §10 leaves out of scope is ADR-0042.

## Context

Competitors offer online booking in their base tariff. ACP already has the planner calendar (ADR-0019), a slot engine (`findWorkshopSlots` in `workshop-planner.slots.ts`, exposed as `WorkshopPlannerService.listAvailableSlots`) and a bay-lock booking guard (`WorkshopScheduleService.assertCanBook` / `assertBayFree`). It has no appointment types, no public booking form and no accept flow.

The public surface follows the pattern of the public estimate approval (ADR-0025 §7): narrow unauthenticated routes, generic 404, throttling, `noindex`, no tenant data beyond what the page needs. Notifications go through the `NotificationOutbox` (ADR-0025 §6). Site scope follows ADR-0022, tenant isolation ADR-0013, status guards ADR-0011.

## Decision drivers

- A booking comes from real planner capacity, never from a separate calendar.
- An online request never becomes a workshop order without a human accepting it.
- Public traffic can block at most a bounded share of capacity (daily cap, online share, open-hold cap), and staff can clear it in bulk. It cannot enumerate other customers.
- Default off. A tenant that does nothing sees no change.
- Minimal personal data, transactional email only, no marketing.

## Decision

### 1. Feature flag `online_booking`

- Flag name: **`online_booking`**. Stored per tenant as `Tenant.online_booking_enabled Boolean @default(false)` (same pattern as `custom_fields_enabled`). **Default: off.**
- Only tenant admins can change it, in Settings → Workshop → Online booking. The switch itself stays visible to admins when off; nothing else of the feature does.
- The tenant flag may be on with zero published sites. A site takes part only with `is_published = true` (§3), and publishing requires a `privacy_notice_url` (§9.1); the API rejects publishing without it (`ONLINE_BOOKING_PRIVACY_NOTICE_REQUIRED`).

**Flag off (testable requirements for N1-2a / N1-4):**

| # | When the flag is off | Then |
|---|---|---|
| F1 | `GET /book/<slug>` in core-web | renders the generic not-found page, same as an unknown slug |
| F2 | any `/api/public/online-booking/:slug/**` endpoint | `404` with the same body as an unknown slug; no hint that the slug exists or that booking is disabled |
| F3 | staff UI | no booking-request inbox, no navigation entry, no planner layer for requests, no Cmd+K actions on open requests. Exception for retention (§9.3, AUT-3782): the decided requests and their Sperrvermerk stay reachable from the online-booking settings (page, history API, hold API, Cmd+K) |
| F4 | switching it off while requests are open | in the same transaction, every `PENDING_VERIFICATION` and `HELD` request of the tenant becomes `EXPIRED` and releases its hold; `HELD` ones get the rejection email with reason `ONLINE_BOOKING_DISABLED` (§8). The same applies per site when a site is unpublished or deactivated |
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
| `daily_online_cap` | `4` | max online bookings per local calendar day at this site (§6.2) |
| `max_open_holds` | `20` | max unexpired `HELD` requests at this site at any time (§6.3) |
| `online_share_percent` | `50` | max share (1–100) of the day's bookable bay-minutes that online bookings may occupy |
| `hold_ttl_hours` | `24` | lifetime of a verified hold (2–72), extended over closed hours (§4.3) |
| `min_lead_hours` | `24` | earliest offered slot start relative to now |
| `max_days_ahead` | `42` | booking horizon |
| `privacy_notice_url` | — | required to publish (§9.1) |
| `intro_text` | `null` | optional short text shown on the page |

Public paths:

- Frontend: `/book/<slug>`, outside `AuthProvider`, public and unauthenticated. **Cmd+K parity does not apply** to this page (no staff session); this ADR records the exemption.
- API, all under `/api/public/online-booking/:slug`:
  - `GET /` — site profile: workshop display name, address, opening hours, online-bookable appointment types, `privacy_notice_url`, ALTCHA challenge endpoint.
  - `GET /slots?appointmentTypeId&from&to` — free start/end times only (§6.6). `from`–`to` at most 8 days (same limit as `parsePlannerRange`), else `400`.
  - `GET /altcha-challenge` — proof-of-work challenge.
  - `POST /requests` — create request (§4).
  - `POST /requests/:requestId/verify` — submit OTP and slot (§4.3).
  - `POST /requests/:requestId/resend` — send a new OTP (§4.2).
- The slug resolves server-side to `{ tenantId, siteId }` through one narrow lookup (ADR-0025 §7 pattern, `system-prisma-allowlist`). The public controllers then call planner and booking services with **explicit** `{ tenantId, siteId }` (N1-2b refactor of `listAvailableSlots` and the booking guard); they never fall back to an ambient tenant or site context, and never take `tenantId` or `siteId` from the request.
- Response headers as for the estimate approval page: `Cache-Control: no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`.

### 4. Request lifecycle, email/OTP and ALTCHA

New tenant- and site-scoped model `WorkshopBookingRequest` with status:

```
PENDING_VERIFICATION ──verify──▶ HELD ──accept──▶ ACCEPTED (→ WorkshopOrder SCHEDULED)
        │                         │──reject──▶ REJECTED
        └──TTL──▶ EXPIRED         └──TTL / flag off──▶ EXPIRED
```

1. **Submit** (`POST /requests`): body carries the ALTCHA solution, appointment type, chosen slot start, and the fields of §9.4. The server verifies the ALTCHA payload (self-hosted, HMAC-signed challenge, 5-minute validity, difficulty tuned to about 1 s on a mid-range phone, configurable). Single use is enforced across instances by a DB row per solved challenge (unique challenge hash, deleted after expiry). The server stores the request as `PENDING_VERIFICATION` and enqueues an OTP email, subject to two silent brakes against mail-bombing third parties:
   - **Per recipient:** at most 5 OTP emails per hour and 10 per day to the same normalised email, platform-wide. Counted in a tenant-free table keyed by an HMAC of the normalised email (no plaintext address, no tenant id), rows deleted after 24 h. This is a deliberate platform-level table outside row-level tenancy (ADR-0013): it holds no tenant data and is never read back into a tenant response. Over the cap the request is stored with `otp_suppressed = true` and no email is sent.
   - **Per site (storage bound only):** at most 1000 `PENDING_VERIFICATION` requests at a site at any time, far above any legitimate peak. A Sentry warning fires at 500 so staff can react; over 1000 nothing is stored and no email is sent. Unverified rows expire after 15 minutes anyway.

   **No capacity is reserved and no per-person limit is checked at this step.** The response is always `202` with a `requestId` (a fresh random id when nothing was stored) once the ALTCHA and the fields are valid, so it never reveals existing requests or the brakes.
2. **OTP:** 6 digits, CSPRNG, stored as a hash with `otp_issued_at`, valid **10 minutes**, max **5** verify calls per request in total, then the request is `EXPIRED`. **Resend** (`POST …/resend`, same scoping and generic answers as verify): at most 3 per request, at most once per 60 s, subject to the per-recipient cap; it replaces the code hash, restarts the 10 minutes, invalidates the previous code and does **not** reset `otp_attempts`. An unverified request expires 15 minutes after submit, whatever the resends. After 60 s the verify page always shows a fixed "No code received? Call the workshop" line with the workshop phone; it is shown whether or not a mail was sent, so it reveals nothing about the brakes.
3. **Verify** (`POST /requests/:id/verify`, body: code and slot start):
   1. **Consume an attempt first, in its own committed statement**, scoped to the `{ tenantId, siteId }` resolved from the slug: `updateMany where { id, tenant_id, site_id, status: PENDING_VERIFICATION, otp_attempts < 5, created_at > now − 15 min } data: { otp_attempts: { increment: 1 } }`. Every verify call consumes one attempt, whether the code is wrong, right, or the slot turns out to be taken, so a rolled-back booking transaction never refunds an attempt.
   2. **Count 0:** read the request with the same `{ id, tenant_id, site_id }` scope.
      - Already `HELD` (a client retry after a lost response) → `200` with the hold's date and time, nothing changed (idempotent).
      - Still `PENDING_VERIFICATION` (attempts or time used up) → expire it with a guarded `updateMany where { id, tenant_id, site_id, status: PENDING_VERIFICATION }`, then `410 ONLINE_BOOKING_REQUEST_GONE`.
      - Anything else, including an unknown id or an id of another workshop → `410 ONLINE_BOOKING_REQUEST_GONE`, same body.
   3. Code older than 10 minutes (`otp_issued_at`) → `410 ONLINE_BOOKING_OTP_EXPIRED` (the customer may resend). Code hash differs (constant-time compare) → `400 ONLINE_BOOKING_OTP_INVALID`.
   4. Run the booking path (§5). On success the request becomes `HELD` with `bay_id`, `scheduled_start_at`, `scheduled_end_at`, `hold_expires_at = min(now + hold_ttl_hours, slot start)`. If `now + hold_ttl_hours` falls outside the site's effective opening hours (closed weekdays and holidays count, the break does not), the end moves to two hours after the next opening, still never past the slot start (AUT-3805).
   5. Slot gone or invalid → `409 ONLINE_BOOKING_SLOT_TAKEN`; the request stays `PENDING_VERIFICATION` and the customer may call verify again with another slot and the same code while attempts and time remain. Open-hold or per-person limit reached (§6.3–6.4) → `409 ONLINE_BOOKING_CONTACT_WORKSHOP`, one generic "please call the workshop" message that does not say which limit hit. Daily cap or online share of the day reached (§6.2, §6.5) → `409 ONLINE_BOOKING_DAY_FULL` (AUT-3432): the slot list already omits full days, so the page sends the customer back to the calendar with every input kept.
4. **Accept** (staff, §7): `HELD` → `ACCEPTED`, creates the `WorkshopOrder`.
5. **Reject** (staff): `HELD` → `REJECTED` with a reason (§8); no free text goes to the customer.
6. **Expiry cron:** Cloud Scheduler job (OIDC, `cron-invoker-oidc.guard`) every 5 minutes sets `EXPIRED` on `PENDING_VERIFICATION` past 15 minutes and on `HELD` past `hold_expires_at`, using guarded `updateMany` (ADR-0011). `HELD` → `EXPIRED` enqueues the rejection email with reason `EXPIRED`; `PENDING_VERIFICATION` → `EXPIRED` sends nothing. Correctness does not depend on the cron: every capacity query treats a hold with `hold_expires_at <= now` as free (§6.1).

All transitions are atomic status guards (`updateMany where { id, tenant_id, site_id, status }`); a count of 0 is a 409. Guards on `HELD` (accept, reject) also require `hold_expires_at > now`, so an expired hold the cron has not processed yet can no longer be accepted.

Rate limits (in-process sliding window) are keyed **by IP only** and run **before** slug resolution, so known and unknown slugs answer identically: `POST /requests` 10/h, `verify` 20/h, `GET /slots` 120/h. There is no per-slug limit: it would let anyone lock a workshop's real customers out. Per-site damage is bounded by §6 instead. IP addresses are not persisted on the request row.

Product decision 2027-01-02 (AUT-4943): a blocked caller is free again as soon as its oldest counted call is one hour old, and refused calls do not count. Before, the first refused call started a new block of one hour. `Retry-After` names the seconds until the next call is free. The setting is central in `AppThrottlerGuard` and applies to every `@nestjs/throttler` limit; this replaces the "fixed window" in the first version of this section.

### 5. Transactional booking path

**Verify (public).** One `prisma.$transaction`, lock order fixed (site before bay, as in staff intake):

1. Recheck flag on, site published, tenant and site active, appointment type active and `is_online_bookable` (otherwise the generic 404).
2. **Lock the site row** with `lockSitesAndAssertActive` (`SELECT … FOR UPDATE`, `site/document-retarget.helpers.ts`). This serialises cap, share and hold counting per site.
3. **Check that the slot is valid:** run `findWorkshopSlots` for exactly the requested window (type duration rounded up to `slot_minutes`) with the §6.6 constraints (opening hours, holidays, grid alignment, `min_lead_hours`, `max_days_ahead`). The requested start must be in the result, otherwise `409 ONLINE_BOOKING_SLOT_TAKEN`. A crafted request for 03:00, a holiday or a time inside the lead window fails here.
4. Check §6.2–6.5 (daily cap, open holds, per person, share).
5. **Pick and lock a bay:** try candidate bays one at a time in slot-engine order (`sort_order`, then `id`). For each, lock the bay row (existing `assertCanBook` pattern, `updateMany` on `Bay where { id, tenant_id, site_id, is_active }`) and run `assertBayFree` including holds (§6.1); take the first free one. None free → `409 ONLINE_BOOKING_SLOT_TAKEN`.
6. Write `HELD` with the bay and window; commit.

**Accept (staff).** Uses the normal staff booking path: `lockSitesAndAssertActive`, then `assertCanBook` (bay lock + `assertBayFree`) with the request's own hold excluded, plus the guarded `HELD → ACCEPTED` transition, the `WorkshopOrder` insert and the outbox row, all in one transaction. Daily cap, share, open-hold and per-person limits are **not** checked on accept: they bound public traffic, and staff decide what they confirm, as for a phone booking.

The customer never picks or sees a bay.

**Realtime.** Public and cron transitions run without a user context, so the Prisma realtime extension emits nothing for them. After commit, verify, the expiry cron and flag-off/unpublish expiry call `DashboardRealtimeService.emitEntityUpdated(tenantId, …)` explicitly for each affected request. `WORKSHOP_BOOKING_REQUEST` is added to the realtime entity types and to `dashboard-entity-map.ts`. N1-3a tests that a public verify refreshes the staff inbox.

### 6. Capacity rules

Rules 2–5 apply on public verify only (§5). An "online booking" is an unexpired `HELD` request, or a `WorkshopOrder` created from an online request (`WorkshopOrder.online_booking_request_id`, nullable, unique). Accepted bookings are counted **through the order** (its `scheduled_start_at`, any status except `CANCELLED`), so a moved order counts on its new day and a cancelled or deleted order stops counting. A request added to an existing order created none and does not count (AUT-3781).

1. **Verified holds occupy the bay.** `assertBayFree` and `findWorkshopSlots` treat every `WorkshopBookingRequest` with `status = HELD AND hold_expires_at > now` as an occupying window on its bay, for staff bookings and public slots alike. `PENDING_VERIFICATION` requests never occupy. A staff booking that collides with a hold fails with the existing bay-conflict error, and the conflict names the hold as an online request (staff-only text). The planner shows holds as a separate "online request" layer.
2. **Per-site daily cap:** (online bookings starting on that local day, site timezone) + 1 ≤ `daily_online_cap`.
3. **Open-hold cap:** (unexpired `HELD` requests at the site) + 1 ≤ `max_open_holds`. This bounds how much bay time verified but fake requests can block at once.
4. **Per person:** (unexpired `HELD` requests at the site with the same normalised email, trimmed and lowercased, **or** the same normalised plate, uppercase without spaces or hyphens) + 1 ≤ 2. Checked at verify, after mailbox ownership is shown, never at submit (§4.1).
5. **Online share:** (minutes of online bookings on that local day) + the new duration ≤ `online_share_percent` × the day's bookable bay-minutes (active bays × effective opening hours from `effectiveHours`, holidays applied).
6. **Public slot list** offers only start times on the site's slot grid, inside effective opening hours, within `[now + min_lead_hours, today + max_days_ahead]`, where rules 1, 2 and 5 hold; duration = type duration rounded up to `slot_minutes`.

Cap and share count only online bookings; staff bookings are affected only by rule 1. When a hold blocks a bay staff need, they reject it (single or bulk, §7).

### 7. Accept and reject (staff)

- Staff inbox lists `HELD` requests for the active site (ADR-0022). Accept, reject and bulk reject are registry actions `bookingRequest.accept` / `bookingRequest.reject` / `bookingRequest.rejectSelected`, reachable via Cmd+K, gated to roles that may book in the planner. Mutations are `server-confirmed` (capacity is decided by the server).
- **Accept:** staff links the request to an existing customer and vehicle or creates new ones. The UI may suggest matches by exact email or normalised plate **within the tenant, staff-only**; there is no automatic merge. Staff may change bay or time before accepting; the normal planner guard applies and the confirmation email states the final time. If the final start differs from the requested one (AUT-3791), the request keeps the requested start (`requested_start_at`), and subject and text name both times; the customer's consent by link is AUT-3869. Accept creates a `SCHEDULED` `WorkshopOrder` with `appointment_type_id` and `online_booking_request_id`. That is the only link between the two: one FK on the order side (`onDelete: Restrict`; request rows are anonymised, never deleted once an order exists). Deleting the order removes the link and the order stops counting (§6); the request stays `ACCEPTED`. N1-3a records this in `docs/deletion-policy.md`. `intake_channel` (ADR-0025 §7) does not exist in the schema yet; N1 neither adds nor sets it (open point L6).
- **Reject:** fixed reason (§4.5), rejection email.
- Realtime: see §5. Staff transitions use the normal Prisma extension; public and cron transitions emit explicitly.
- Deletion: booking requests are not deletable by users; retention (§9.3) anonymises them. N1-3a adds the entity to `docs/deletion-policy.md`.

### 8. Email (no SMS in v1)

Transactional templates through `NotificationOutbox` with `message_class = TRANSACTIONAL`, de and en, language from the page language at submit:

| Event | When | Content |
|---|---|---|
| `ONLINE_BOOKING_OTP` | submit, resend | code, validity, workshop name; nothing else |
| `ONLINE_BOOKING_RECEIVED` | successful verify (AUT-3803) | not yet confirmed, requested date and time, appointment type, license plate, workshop address and phone, answer-by time (hold expiry) |
| `ONLINE_BOOKING_ACCEPTED` | accept | date, time, appointment type, workshop address and phone, how to cancel (call or reply), privacy-notice link |
| `ONLINE_BOOKING_REJECTED` | reject, hold expiry, flag off, site unpublished or deactivated | neutral text per reason, workshop phone, privacy-notice link |
| `WORKSHOP_APPOINTMENT_CANCELLED` | staff cancel the order before its appointment and keep "email the customer" ticked (AUT-3784); also with the flag off | date, time, appointment type, optional staff message, workshop phone |

Reason enum `WorkshopBookingRequestReason`, one de/en text each: `NO_CAPACITY`, `SERVICE_NOT_OFFERED`, `CONTACT_US`, `OTHER` (staff choose these), `EXPIRED` (hold TTL), `ONLINE_BOOKING_DISABLED` (flag off, site unpublished or deactivated).

Product decision 2026-12-20 (AUT-3803): the "request received" email is sent once per verified request, because the answer can take up to the hold TTL; this replaces the earlier v1 exclusion. No advertising, upsell, review requests or tracking pixels in any of them. No calendar attachment in v1.

New API error codes (`ONLINE_BOOKING_SLOT_TAKEN`, `ONLINE_BOOKING_CONTACT_WORKSHOP`, `ONLINE_BOOKING_DAY_FULL`, `ONLINE_BOOKING_REQUEST_GONE`, `ONLINE_BOOKING_OTP_INVALID`, `ONLINE_BOOKING_OTP_EXPIRED`, `ONLINE_BOOKING_CAPTCHA_INVALID`, `ONLINE_BOOKING_PRIVACY_NOTICE_REQUIRED`) go into `apps/core-api/src/common/errors/catalog/<module>.json` with `public: true`, followed by `npm run error-codes:generate`, in the ticket that introduces them.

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

#### 9.3 Retention of booking requests (confirmed 2026-12-20, built in AUT-3782)

| Request state | Personal data kept | Then |
|---|---|---|
| `PENDING_VERIFICATION` → `EXPIRED` (never verified, incl. `otp_suppressed`) | 7 days after expiry | hard delete |
| Per-recipient OTP counter | HMAC of the email only | deleted after 24 h |
| `REJECTED` / `EXPIRED` after verification | 90 days after the final status | anonymise (keep date, type, status, reason; drop name, email, phone, plate, message) |
| `ACCEPTED` | the data now lives in customer, vehicle and order, under their retention | request row anonymised 90 days after accept; the order keeps its `online_booking_request_id` |
| OTP hash | until verify or expiry | delete |
| Outbox rows of booking emails (OTP, accepted, rejected) | `recipient_email`, `subject`, `body`, `payload` | cleared on the same schedule as the request they belong to (7 days or 90 days above). This overrides the 3-year metadata retention of ADR-0025 §10 for these rows; status, provider id and timestamps stay |

A daily job (same cron mechanism as §4.6) applies this. Data-subject requests go to the workshop as controller.

- The periods live in one constant (`ONLINE_BOOKING_RETENTION`); the job and the notice on the booking page read it.
- A Sperrvermerk (`retention_hold`, set by staff on the request) keeps a request during a dispute or an open access request. It also works while the feature flag is off (§1, F3).
- Anonymising and setting a Sperrvermerk keep `updatedAt`, so old rows do not move above current decisions in the history.
- Before an accepted request is anonymised, the customer's message is added to the order notes if the order no longer holds it.
- Tenants with requests from before the job get counts only, until an owner or admin approves the deletion once.

#### 9.4 Minimal fields

Required: name, email, licence plate, appointment type, slot. Optional: phone, make/model, a message (max 500 characters). Not collected: address, date of birth, VIN, mileage, payment data. Make/model and the message are free text; the form does not ask for anything else.

#### 9.5 No third-party data on the public page

- The slot list returns start and end times only. It never returns bay ids, bay names, order numbers, customer names, plates, vehicle data, mechanic names or the reason a time is unavailable.
- Submit always answers `202`, independent of existing requests. At verify, a limit hit answers one generic "please call the workshop" message that does not say whether the email, the plate or a site limit was the reason.
- The site profile contains only the workshop's own business data.

#### 9.6 Open questions for Legal

- **L1** Controller/processor split as described: correct? Does the existing processing agreement cover public booking, or does it need an addendum?
- **L2** (answered 2026-12-20) The periods in §9.3 (7 and 90 days) stay, for Austria and Germany. Internal research, not reviewed by a lawyer.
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
- Residual abuse risks, accepted for v1: someone can spend a person's OTP budget (5/h, 10/day) by submitting with that person's email, so their genuine request gets no code for that period; the fallback is the "call the workshop" line. A sustained flood of about 4000 submits/h from rotating IPs could fill a site's pending ceiling; the Sentry warning at 500 is the signal, and the flag or `is_published` is the switch.

## Ticket scenarios

| Scenario (AUT-1144) | Where this ADR states it |
|---|---|
| 1. Flag, 404 when off, hold/accept semantics, capacity limits named | §1, §4, §5, §6 |
| 2. GDPR notice, consent without bundled marketing, retention as explicit sections with open questions | §9.1, §9.2, §9.3, §9.6 |
| 3. Flag default off; off hides UI and 404s `/book/<slug>` and public endpoints | §1 table F1–F5 |

## Related

- ADR-0001 realtime, ADR-0011 status guards, ADR-0013 tenancy, ADR-0019 planner calendar, ADR-0022 site scope, ADR-0025 notifications and public approval route, ADR-0026 public API (read-only).
