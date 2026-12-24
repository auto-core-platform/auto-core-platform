# Tyre storage (Reifeneinlagerung)

Customer-owned wheel/tyre sets tracked per site with storage location, season, check-in/out history, and a manual due-for-swap list. This is **not** parts inventory: no stock ledger, valuation, invoices, or outbound reminders.

## Data model

- `TyreSet` — customer (required), optional vehicle, site, optional `StorageLocation`, season, status, bin label, planned swap date.
- `TyreSetEvent` — append-only ledger (`CHECK_IN`, `CHECK_OUT`, `MOVED`, `INSPECTED`, `DISPOSED`, `OWNER_CHANGED`). Current status/location must match the last state-changing event.
- `TyreStorageSettings` — tenant singleton for season swap defaults (1 Mar summer / 1 Oct winter by default) and due-list window (days).
- Legacy `tread_depth_mm_json` on sets and events stays readable and is not rewritten. New tread evidence lives in `TyreMeasurement` / `TyreWheelReading`; see [tyre measurement](tyre-measurement.md).

## API

- `GET/POST/PATCH/DELETE /api/tyre-sets`
- `POST /api/tyre-sets/:id/check-in|check-out|move`
- `POST /api/tyre-sets/:id/storage-fee` bills the current season's fee for a stored set onto an open order. At most one valid fee per set and season; removing its line or cancelling its order reopens it.
- `POST /api/tyre-sets/swap` (Räderwechsel on a work order: check-out of the stored set and check-in or create of the removed one in one transaction, both or nothing; `Idempotency-Key` makes a repeat safe)
- `POST /api/tyre-sets/:id/inspect` (condition record without changing status/location)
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

## autoscan daily picking

An explicitly assigned outgoing set on a booked wheel-change or tyre pickup order appears on the dated picking list for its tyre warehouse. Today and the next working day have separate lists. Scanning the assigned label checks the set out once and records the event against the workshop order. From **Räderwechsel**, staff can then store the removed set. [Integration spec](../Inventory/scanner-task-lists.md#tyre-hotel-picking-lists) · [ADR-0044 §14](../../01-ADR/2026-12-05-autoscan-scanner-integration.md#14-home-screen-tasks-and-tyre-hotel-picking-lists)

## Non-goals

TPMS/legal profile checks, automated email/SMS, parts catalog sales.
