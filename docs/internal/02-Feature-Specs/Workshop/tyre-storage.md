---
title: "Tyre storage (Reifeneinlagerung)"
date: "2026-10-02"
module: "Workshop"
status: implemented
tags: [feature-spec, workshop, tyre-storage]
---

# Tyre storage (Reifeneinlagerung)

Customer-owned wheel/tyre sets tracked per site with storage location, season, check-in/out history, and a manual due-for-swap list. This is **not** parts inventory: no stock ledger, valuation, or invoices. Staff can send season-swap reminders by email from the list (AUT-2100); nothing is sent automatically.

## Data model

- `TyreSet` — customer (required), optional vehicle, site, optional `StorageLocation`, season, status, bin label, planned swap date.
- `TyreSetEvent` — append-only ledger (`CHECK_IN`, `CHECK_OUT`, `MOVED`, `INSPECTED`, `DISPOSED`, `DISPOSAL_REVERTED`, `OWNER_CHANGED`). Current status/location must match the last state-changing event.
- `TyreSetDisposal` — consent record of a disposal (reason, consent type `WRITTEN`/`VERBAL`, date, and for verbal consent person, time, staff member) with state `PENDING`, `DISPOSED`, `OBJECTED`, `CANCELLED` or `REVERTED`. At most one `PENDING`/`DISPOSED` record per set.
- `TyreSetDocument` — consent document or disposer's proof (PDF, JPEG, PNG, 10 MB) in private storage.
- `TyreStorageSettings` — tenant singleton for season swap defaults (1 Mar summer / 1 Oct winter by default) and due-list window (days).
- Legacy `tread_depth_mm_json` on sets and events stays readable and is not rewritten. New tread evidence lives in `TyreMeasurement` / `TyreWheelReading`; see [tyre measurement](tyre-measurement.md).

## API

- `GET/POST/PATCH/DELETE /api/tyre-sets`
- `POST /api/tyre-sets/:id/check-in|check-out|move`
- `POST /api/tyre-sets/:id/storage-fee` bills the fee a stored set owes onto an open order. A fee covers one stay (AUT-4694): the season of the check-in (30 days ahead of a swap day counts for the coming one), and a later season only once the set is still stored `storage_fee_grace_weeks` (default 6) after its swap day; the due window of the reminders plays no part. At most one valid fee per set and season; removing its line or cancelling its order reopens it. The line is always paid by the customer (changeable on the line) and goes to the wheel-change task (recognised by task title or labor text), else the first customer-paid task, else an own task "Reifeneinlagerung" (AUT-4629).
- `POST /api/tyre-sets/swap` (Räderwechsel on a work order: check-out of the stored set and check-in or create of the removed one in one transaction, both or nothing; `Idempotency-Key` makes a repeat safe)
- `POST /api/tyre-sets/:id/inspect` (condition record without changing status/location)
- Disposal (AUT-4168, see below): `POST :id/dispose`, `GET :id/disposal`, `POST :id/disposal/complete|objection|revert`, `POST :id/documents`.
- Worn or old tyres (AUT-4196): `?condition=LOW_TREAD|TOO_OLD` filters the offset and cursor list and the capped count, judged like the set page (latest measurement, else recorded depths; disposed sets never match). `POST /api/tyre-sets/:id/customer-informed` (desk roles) stores `customerInformedAt`; an owner change clears it.
- `GET /api/tyre-sets/due-for-swap` and `GET /api/tyre-sets/due-for-swap/export` (CSV, no messaging)
- `GET/PUT /api/tyre-sets/settings`
- Set detail and list rows include `latestMeasurement` (wheels, frozen evaluation, `worstStatus`) when tread evidence exists.
- RBAC: `OWNER` / `ADMIN` / `SALES` write (Linear's SERVICE_ADVISOR maps to tenant `SALES`; no separate tenant role exists); `TECH` read on the own site (including `search` and `racks`), and may call `check-in`, `check-out`, `move` and `inspect` with `wheels`, but not bill the storage fee or dispose (AUT-4182).
- `check-in`, `check-out` and `inspect` accept optional `wheels` and write one event-linked measurement in the same transaction; events without readings behave as before. Validation reuses the measurement capture rules.
- Owner mismatch (AUT-4161): `check-out` for another customer than the set's owner (customer of the named order, else holder of the set's vehicle) needs `confirmOtherOwner: true`, else 422 `TYRE_SET_OTHER_OWNER`. Picking and depot removal cannot confirm and are refused.
- `PATCH /api/tyre-sets/:id` with `customerId` reassigns a set (a vehicle-linked set only to the vehicle's holder) and writes `OWNER_CHANGED` with both customer ids.
- Legacy backfill: `npm run db:backfill:tyre-measurements --workspace=core-api` (dry-run) then `-- --execute`; idempotent, middle-point only, legacy JSON untouched.

## UX

- **Reifenlager** list (`/workshop/tyre-storage`) with filters, due toggle, CSV export, tablet-friendly actions.
- Vehicle and workshop order detail show linked sets (read-only chips).
- Printable storage tag from set detail (browser print stylesheet).
- **Gebühr verrechnen** on the set page and in the **Gebühr offen** list.

## Disposal

The wheels belong to the customer: no disposal without consent, and silence is no consent. Only a set in storage can be disposed of (`TYRE_DISPOSE_ON_VEHICLE` for one on the vehicle).

- Written consent (letter, e-mail, SMS, signature on device): date and document required; disposed at once.
- Verbal consent: person, date, time and staff member required. A confirmation e-mail goes to the customer in the same transaction; without a confirmed address the request is refused. The set stays in storage, marked for disposal.
- The 14 days count from the day the confirmation is queued (site time zone). "Jetzt entsorgen" needs the period to be over and the mail accepted by the provider. An objection, a check-out or a change of the set's owner lifts the mark: the consent belongs to the customer who gave it (`consent_customer_id`, re-pointed by a customer merge). The Art. 15 export gives the record and its confirmation e-mail to that customer (`tyre_set_disposals`), not to a later owner of the set.
- Undo: the member who disposed within 15 minutes; `OWNER`/`ADMIN` at any time ("Wieder aufnehmen"). The set returns to storage with a `DISPOSAL_REVERTED` event.

## autoscan daily picking

An explicitly assigned outgoing set on a booked wheel-change or tyre pickup order appears on the dated picking list for its tyre warehouse. Today and the next working day have separate lists. Scanning the assigned label checks the set out once and records the event against the workshop order. From **Räderwechsel**, staff can then store the removed set. [Integration spec](../Inventory/scanner-task-lists.md#tyre-hotel-picking-lists) · [ADR-0044 §14](../../01-ADR/2026-12-05-autoscan-scanner-integration.md#14-home-screen-tasks-and-tyre-hotel-picking-lists)

## Non-goals

TPMS/legal profile checks, automatic email/SMS without a staff action, parts catalog sales.
