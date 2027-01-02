---
title: "Workshop Order Lifecycle & Job Cards"
date: "2026-04-12"
module: "Workshop"
status: accepted
linear-project: "3f6b9a20628c"
linear-milestone: "N/A"
tags:
  - feature-spec
  - workshop
  - pdf
---

# Workshop Order Lifecycle & Job Cards

## Summary

> The Workshop module manages the intake, repair sequence, labor allocation, and completion of vehicle servicing. It unifies customer CRM data, vehicle data, inventory parts, and standardized labor operations into a cohesive "Workshop Order". Orders with `purpose = STOCK_PREP` (ADR-0016) run on dealer-owned stock cars: they **must not** create a customer invoice; costs post to `VehicleLedgerEntry` as `WORKSHOP_COST`. This module also includes asynchronous, background PDF generation for printing professional Job Cards for mechanics and customer receipts.

---

## User Stories

- As a **Service Advisor**, I want to **intake a vehicle** so that **I can record the customer's reported issue, fuel level, and odometer reading.**
- As a **Mechanic**, I want to **receive a printed PDF Job Card** so that **I know exactly which tasks and labor operations I need to perform on the vehicle.**
- As a **Mechanic**, I want to **dictate diagnostic notes in my preferred spoken language** so that **the system can translate them into the workshop note language without forcing me to type on a tablet.**
- As a **Service Manager**, I want to **track the status of each task** so that **I can accurately bill the customer and convert the completed order into a final Sales Invoice.**

---

## Database Impact

### Core Tables

| Table | Purpose | Key Constraints / Notes |
|-------|---------|-------------------------|
| `WorkshopOrder` | Master document for a workshop visit | Links to `Customer` (required for `CUSTOMER_REPAIR`; optional for `STOCK_PREP` — ADR-0016) and `Vehicle`. Tracks `status`, `purpose`, `odometer`, `fuel_level` and generated PDF. |
| `WorkshopTask` | A specific job within the order (e.g., "Replace Brakes") | Belongs to `WorkshopOrder`. Has its own sub-status (`NOT_STARTED` -> `DONE`). |
| `WorkshopTaskLineItem`| Parts or Labor consumed by the task | Represents either a `PART` (SKU referenced) or `LABOR` (code referenced). Tracks `quantity` and `unit_price`. |

### Deletion Policy Impact

> Governed by `docs/deletion-policy.md`.
- `WorkshopOrder`: **Conditional (future API)**. Prefer cancel/archive flow. If a delete endpoint is added, limit to pre-work intake states only (`SCHEDULED` or `INTAKE`). Blocked once `IN_PROGRESS` or later, or if an `Invoice` has been generated. Deleting cascades to `WorkshopTask` and their `WorkshopTaskLineItem` children.
- `WorkshopTask`: **Conditional**. Allow only when parent `WorkshopOrder` is not `INVOICED` and the order has no non-draft invoice. A draft invoice does not block the deletion; it counts as stale afterwards. Cascades to `WorkshopTaskLineItem`.

---

## State Machine & Transitions

The module uses two interacting state machines:

### Workshop Order Status (`WorkshopOrderStatus`)
1. **`SCHEDULED`**: Future appointment.
2. **`INTAKE`**: Vehicle is physically present; keys are taken.
3. **`IN_PROGRESS`**: Work has begun on at least one task.
4. **`COMPLETED`**: All tasks are `DONE`. Vehicle is ready for pickup.
5. **`INVOICED`**: A final `Invoice` has been generated. The order is now locked.

### More than one open order per vehicle (AUT-4395, decided 2026-12-25)

A vehicle may have more than one open order, for example an accident repair that waits for the insurer next to a service.

- **Warning and confirmation.** A create that meets an open order answers `409` `VEHICLE_HAS_ACTIVE_ORDER` with its `orderId` and `orderNumber`. The check-in dialog and the planner sheet show it as a warning with a link and "Create second order". The retry names the confirmed orders in `confirmedOpenOrderIds`.
- **Double creation stays blocked.** Only the named orders are let through. An order the user was not warned about, also the one a repeated request just created, answers `409` again. Creates of one site are serialised by the site lock.
- **Which orders are in the way** is unchanged: a job in the workshop meets every open order (with `createSeparate`, not later appointments), an appointment only an open order on the same day (AUT-3776).
- **Views.** The check-in search lists all open orders of a vehicle (`active_orders`; `active_order` is the leading one). The board shows each order as its own card.
- **Import.** Both orders are taken over as they are and never merged, see [open orders](../Platform/migration-csv-open-orders.md).
- **Still blocked without a confirmation:** online booking acceptance without attaching, booking package, stock preparation, loaner damage follow-up and the estimate quote API.

### Cancel and stop work (AUT-1159, AUT-3202, decided 2026-12-20)

- **Cancel** (`POST /workshop/orders/:id/cancel`) is only for `SCHEDULED` and `INTAKE` orders without started work. Started work answers `409` `WORKSHOP_ORDER_WORK_STARTED`, which names "Stop work".
- **Cancel with issued parts (AUT-4826).** An issued part goes back into a bin with the cancellation, or the order is finished and billed. "Issued" is every reservation slice with `quantity_consumed > 0`, whatever its status.
  - `GET /workshop/orders/:id/cancel-preview` lists them in `issuedParts` with `issueSource`: `LEDGER` (issued in ACP), `BEFORE_CUTOVER` (issued before an import, without a booking) or `MISSING` (the booking is missing, so the part cannot be returned).
  - The cancel request names every one of them in `issuedReturns` (`reservationId`, `quantity`, and either `locationId` or `staysIssued: true`). `staysIssued` is only for `BEFORE_CUTOVER`: nothing is booked, only audited.
  - A part that is not named, a quantity that changed meanwhile, or `staysIssued` for a part issued in ACP answers `409` `WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED`. A `MISSING` part answers `409` `WORKSHOP_ISSUED_PART_NOT_RETURNABLE`. Nothing changes then.
  - Order inside the one transaction: snapshot for "Storno aufheben", return of the issued parts, release of the staged and reserved rest. The return reverses each issue booking at its original cost and moves the part into the bin; it needs no free tote.
  - A parts requisition that is already `COMPLETED` stays `COMPLETED` after the return.
  - "Storno aufheben" books nothing: the parts are reserved again and must be picked and issued again. Editing an order that is still cancelled answers `400` `WORKSHOP_ORDER_CANCELLED`.
  - Orders cancelled before AUT-4826 with issued parts are not corrected. Way out: undo the cancellation and cancel again with the return, only if the stock of the part was not counted or corrected since. For an imported part this is refused on the old order once the order was imported again, because the issue then belongs to the new order.
- **Lower an issued part (AUT-4827).** `POST /workshop/orders/:orderId/tasks/:taskId/line-items/:lineId/reduce-issued` with `quantity`, `issuedQuantity` (what the user saw) and `returnLocationId` lowers the line below its issued quantity and books the difference into the bin, in one transaction. It works while the order is open and while it is `COMPLETED`; the order status is never written, and an invoice draft becomes outdated. The list save still refuses such a quantity.
  - The newest issue goes back first, each piece at the cost of its own issue. Parts issued before the cutover come last, as one stock adjustment.
  - Ledger: a return that closes the open rest of an issue row is linked to it (`reversal_of_transaction_id`). A return that leaves a rest is a positive `WORKSHOP_CONSUMPTION` without the link, with `reference_id` `WO-RETURN-<issue row id>`. The open rest of a row is its quantity minus these rows, so undo and cancel return only what is still out.
  - No unique key guards the partial return. The task, line and reservation locks and the compared `issuedQuantity` do: a second request gets `409` `WORKSHOP_PART_ISSUE_CHANGED`.
  - Refused: a line on an issued invoice (`WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED`), an order closed without an invoice (`WORKSHOP_ORDER_CLOSED_WITHOUT_INVOICE`), staged or ordered parts that do not fit (`WORKSHOP_LINE_HAS_STAGED_PARTS`), a finished stock preparation (`WORKSHOP_STOCK_PREP_COMPLETED`).
  - Undoing an issue or returning staged parts stays refused on a finished order (`WORKSHOP_PART_UNDO_ORDER_COMPLETED`, `WORKSHOP_PART_RETURN_ORDER_COMPLETED`).
  - **Rollback:** versions before AUT-4827 do not know the `WO-RETURN-` rows, and their undo would book the whole issue back again. After the first partial return, fix forward. If a rollback cannot be avoided, do not undo issues on the old version for the lines of these rows:
    ```sql
    SELECT tenant_id, id, reference_id, parts_reservation_id, quantity
    FROM inventory_transactions
    WHERE type = 'WORKSHOP_CONSUMPTION' AND quantity > 0
      AND reversal_of_transaction_id IS NULL AND reference_id LIKE 'WO-RETURN-%';
    ```
- **Clocked time** counts in whole minutes, like the attendance: start and end are cut to the minute, so 08:00:28 to 09:00:00 is one hour and a start and end within one minute is 0. This holds for the task, the mechanic view, the workshop reports and billing by time; the stored times keep their seconds (AUT-4961).
- **Stop work** (`POST /workshop/orders/:id/abort`, UI "Arbeit abbrechen") ends a started order with a required reason. Running times are closed (all entries are kept for analysis and payroll), unfinished started tasks become `PAUSED`, open estimates are withdrawn, requested parts are cancelled and staged parts go back to stock. A filled box keeps its staging tote, also once the order is invoiced, until the parts desk confirms in the pick list that it was put back.
- **Bill nothing:** the order becomes `CANCELLED`.
- **Bill clocked time only:** the order becomes `COMPLETED` and is invoiced as usual. Labor and fee lines are replaced by one line per task with its clocked hours at the entered net rate, and parts without a catalog article are cancelled; loaner, tyre storage, warranty claim and vehicle sale lines stay. Tasks are not reported as done, and a mechanic cannot complete one. Adding work later (a new task, or a task set back to open) reopens the order and removes the stopped marker (reason and billing stay in the audit log); a note, a deletion or a finished task leaves the order stopped. While the filled box waits for return, adding work answers `409` `WORKSHOP_ORDER_BOX_WAITING`.
- **Refused:** issued (consumed) parts, also partly issued ones (`WORKSHOP_ORDER_PARTS_ISSUED`, undo the issue first), no clocked time when billing time (`WORKSHOP_ABORT_NO_TIME`), an invoice, an open loaner booking or a stock preparation order.

### Service advisor (AUT-4906)

`service_advisor_id` names the employee who looks after the customer of the order. It is no permission and hides no order from anybody.

- **Who.** Any active employee can be set; the pickers list those with the function `SERVICE_ADVISOR` first. A new order takes the active employee linked to the user who creates it, whatever the function; for a booking package this is the user who approves it. Without a linked employee, and for imports and online bookings, it stays empty. Older orders are not filled in.
- **Receiving the car.** Taking over an appointment (`SCHEDULED` to `INTAKE`) or completing the vehicle check-in fills an empty advisor with the user's employee, but only if that employee has the function `SERVICE_ADVISOR`. Taking the intake back removes only the person filled in this way; somebody chosen later stays.
- **Change.** `PATCH /workshop/orders/:id` with `serviceAdvisorId` (`null` removes) and `expectedServiceAdvisorId`, the person the user saw. A different stored one answers `409` `WORKSHOP_ORDER_FIELD_STALE`, a person who is not active `422` `WORKSHOP_ORDER_SERVICE_ADVISOR_INVALID`. Invoiced and cancelled orders and a finished stock preparation keep their advisor.
- **Former employees** stay on their orders with the mark "(inaktiv)" and can still be filtered, but are not offered again.
- **Handover.** `POST /workshop/orders/service-advisor/bulk` changes up to 100 orders and compares the expected advisor per order. Refused orders come back in `failed` with a code, the others are changed. It needs `workshop.order.update`; the web app also needs `employee.read` to offer the people. Removing the advisor is only possible on the single order.
- **Filter.** `serviceAdvisorIds` of the order list takes employee ids, `none` and `me`, separated by commas. `me` is the employee linked to the user; without a link nothing matches, and the empty list says so.
- **Planner.** With the same filter the planner only highlights (`serviceAdvisorOrderIds`) and never hides an appointment, because a hidden one would look like a free time. Only the list of orders without a bay is narrowed. A line above the board names the number of matches, also when there is none.
- **Notices.** Push messages that go to the service advisors (estimate decided, waiting for customer, part requested, parts ready, transfer received) go only to the advisor of the order, if that person can be reached: active login, access to the site, no full-day leave, event switched on and a registered device. Otherwise the whole role gets them. Parts clerks and assigned mechanics keep theirs. Every function can switch these events on, because any employee can be the advisor.
- **Tasks.** A customer question about an estimate and the damage reminder of a loaner with a workshop order go to the advisor first, otherwise to the same person as without an advisor. Open tasks do not move when the order is handed over.
- **Warranty claim.** The advisor is the suggested name; without one it is the signed-in user. Typed values and submitted claims stay.
- **Print.** `LegalEntity.print_service_advisor` (default off) prints an active advisor on the job card and as contact on new estimates. Estimates already sent keep their snapshot.

### Workshop Task Status (`WorkshopTaskStatus`)
1. **`NOT_STARTED`**: Default state.
2. **`IN_PROGRESS`**: Mechanic is actively working on it.
3. **`WAITING_PARTS`**: Work halted due to missing inventory.
4. **`DONE`**: Task is complete.

*Invariant:* A `WorkshopOrder` cannot transition to `COMPLETED` unless all its `WorkshopTask` children are `DONE`.

*Invariant (Vehicle Intelligence / ADR-0021):* A `WorkshopTask` cannot become `DONE` while any `PART` line is `PENDING_PICK` or `STAGED`, has an **active** slice (`status IN (OPEN, ORDERED, STAGED)` AND (`remaining_commitment > 0` OR `quantity_staged > 0`)), or has tote qty staged. `FULFILLED` and `CANCELLED` reservations do not block, including a `CANCELLED` unreceived slice whose formula remaining is still > 0. Invoice creation (`COMPLETED` → `INVOICED` and draft-invoice APIs) repeats this check under the same `WorkshopTask` `FOR UPDATE`. `CANCELLED` part lines are omitted from the invoice projection. `CONSUMED` requires `sum(quantity_consumed) >= line.quantity`. STOCK_PREP `WORKSHOP_COST` uses `WORKSHOP_CONSUMPTION.cost_basis` copied from `tote_cost_basis` (stamped at pick/receive from the latest inbound `ORDER BY created_at DESC, seq DESC`, including null) plus snapshotted labor `internal_cost_rate`. `PartsRequisition` terminal states require **at least one slice**: `COMPLETED` iff zero active and ≥1 `FULFILLED`; `CANCELLED` iff every slice is `CANCELLED`. Empty sheet stays `DRAFT`. One `FULFILLED` plus an active slice stays `ORDERED`.

*Invariant (AUT-2404, AUT-2506):* An open free-text part request (`PART` line without `catalog_item_id`, `REQUESTED`) blocks `DONE` as well. One predicate (`isPartLineBlockingCompletion` / `listBlockingPartLineIds`) serves the mechanic route, the back-office route, the invoice gate and the order DTO (`blocksCompletion` per line), so the finish dialog and the server never disagree. The refusals are 409 `WORKSHOP_TASK_PARTS_INCOMPLETE` (back office) / `MECHANIC_TASK_PARTS_OPEN` (mechanic) for picked-but-not-issued parts and 409 `TASK_HAS_OPEN_PART_REQUEST` for an open request; each carries `parts` (number, description, quantity). Picking in `/workshop/pick-list` only stages (`STAGED`) and never lifts the gate; the **issue** does: `POST /workshop/orders/:orderId/tasks/:taskId/line-items/:lineId/issue` (back office, audited with the actor) and `POST /mechanic/tasks/:taskId/parts/:lineItemId/receive` (assigned mechanic) book the staged quantity out of the tote (`CONSUMED`). An open request is withdrawn with `POST /workshop/part-requests/:lineItemId/cancel` (back office) or `POST /mechanic/tasks/:taskId/parts/:lineItemId/cancel` (assigned mechanic only): `REQUESTED` → `CANCELLED`, audited, realtime event `WORKSHOP_TASK_LINE_ITEM`. The parts desk list shows cancelled requests of the last 7 days (`GET /workshop/part-requests?status=cancelled`). An unknown `catalogItemId` on a new part line answers 400 `WORKSHOP_INVALID_CATALOG_ITEM`.

### Inventory Integration (Parts Consumption)

When a `WorkshopTaskLineItem` of type `PART` is consumed, the backend must create an `InventoryTransaction` with type `WORKSHOP_CONSUMPTION` (negative quantity) through `ledger.service.ts`. This follows the same ledger pattern as sales — developers must never directly decrement `InventoryStock.quantity_on_hand`.

### Invoice Generation (COMPLETED → INVOICED)

When a `WorkshopOrder` transitions from `COMPLETED` → `INVOICED`:

1. Lock the order’s `WorkshopTask` rows `FOR UPDATE` (sorted ids), then re-validate part-line readiness (no `PENDING_PICK`/`STAGED`, no **active** slice, no tote `quantity_staged`). 409 if any remain.
2. An `Invoice` entity is created with `InvoiceItem` lines snapshotting **parts** (`WorkshopTaskLineItem` of type `PART` where `part_execution_status <> CANCELLED`) and **labor** (`type = LABOR`).
3. PART invoice qty is `line.quantity` (equals consumed after leftover-release). Snapshotted fields follow ADR-0004: `unit_price`, `item_name`/`description`, and `revenue_group_name`.
4. The invoice is assigned a sequential number from `InvoiceSequence` and validated against the fiscal lock date (ADR-0003).
5. All of the above executes within a single `prisma.$transaction`.

---

## UX Compliance

### Layout & Actions
- [x] Page-level actions (`Print Job Card`, `Checkout / Invoice`) are **top-right aligned** inside an `<ActionGroup>`.
- [x] Top-left reserved for Order Number, Vehicle Plate, and Breadcrumbs.

### List Pages
- [x] Create button format: `+ Workshop Order`.
- [x] Status cells use shared `StatusBadge` component (`statusClassMap`).
- [x] Row click opens the Order Detail view.

### Form Handling
- [x] Modifying the `WorkshopOrder` header uses **debounced auto-save (750 ms)**.
- [x] Single-field task updates (e.g., Mechanic Notes) use **save-on-blur** via `InlineEdit`.
- [ ] Mechanic tablet diagnostic notes support AI-assisted voice-note drafts. Recordings are captured with `MediaRecorder`, uploaded to the backend as `multipart/form-data`, translated server-side, reviewed/edited by the mechanic, and then saved through the standard diagnostics mutation path.

### Component Design

| Component | Location | Purpose |
|-----------|----------|---------|
| `WorkshopOrderList` | `src/pages/workshop/` | DataTable view of all active orders. |
| `WorkshopOrderDetails`| `src/pages/workshop/` | Main document view. Auto-saves changes. |
| `TaskDetailDrawer` | `src/components/workshop/`| Sliding drawer exposing labor, parts line items, typed notes, and AI-assisted voice-note drafts for a task. |
| `ActionGroup` | `src/components/ui/` | Top-right dropdown grouping secondary actions (like Print PDF). |

---

## API Contract Changes (Retroactive Sync)

### PDF Generation Pipeline
- **Method:** `POST`
- **Route:** `/api/workshop/:id/pdf/generate`
- **Behavior:** Kicks off an asynchronous background job via `CloudTasks` / `Playwright` (ADR-0007). The frontend relies on Real-Time Sync (WebSocket `entity_updated` event) to detect when `pdf_storage_key` is populated and replace the spinner with a "Download PDF" button.

### Mechanic AI Voice Notes
- **Method:** `POST`
- **Route:** `/api/mechanic/tasks/:taskId/voice-notes`
- **Request:** `multipart/form-data` audio file captured after recording stops.
- **Behavior:** Validates tenant, mechanic assignment, MIME type, byte size, duration, and task state; sends the audio to `VoiceTranslationModule`; returns a translated diagnostic-note draft; does not persist the draft until the mechanic accepts it through the diagnostics save flow.
- **Guardrails:** No client-side AI models, no phase-one raw audio WebSocket streaming, no provider credentials in the browser, transient raw-audio retention by default, no transcript/audio content in normal logs, per-mechanic or per-tenant rate limiting.

### OpenAPI Regeneration
- [x] Contract already generated and committed for the existing PDF pipeline.
- [ ] Regenerate contract artifacts when the mechanic voice-note endpoint is implemented:
  - `npm --prefix apps/core-api run openapi:generate`
  - `npm --prefix apps/core-web run api:types:generate`

---

## Real-Time Sync

- [x] `WorkshopOrder` mutations emit socket events.
- [x] `dashboard-entity-map.ts` maps `WorkshopOrder` to invalidate `workshopOrderKeys.detail(id)`.

---

## Testing Plan

### Backend E2E

- [ ] Happy-path: Create WorkshopOrder → Add Tasks → Progress through statuses → Invoice → verify snapshot and ledger entry.
- [ ] Parts consumption creates `WORKSHOP_CONSUMPTION` InventoryTransaction.
- [ ] Cannot transition to `COMPLETED` if any task is not `DONE`.
- [ ] Cannot mark a task `DONE` (or invoice) while a PART line is `PENDING_PICK`/`STAGED`, has an active slice (`status IN (OPEN, ORDERED, STAGED)` and remaining/staged > 0). Fully consumed `FULFILLED` slices and zero-receipt `CANCELLED` slices do not block.
- [ ] Invoice omits `CANCELLED` part lines.
- [ ] STOCK_PREP `WORKSHOP_COST` equals consumption `cost_basis` copied from `tote_cost_basis`; live catalog cost change after pick/consume does not alter it.
- [ ] Fiscal lock date validation on `COMPLETED → INVOICED` transition.
- [ ] PDF generation pipeline triggers on `INVOICED` transition.
- [ ] Mechanic voice-note endpoint rejects unassigned tasks, wrong tenant, disallowed MIME types, oversized files, too-long recordings, and silent/empty recordings.
- [ ] Mechanic voice-note endpoint returns a translated draft without persisting diagnostic notes until the diagnostics save mutation accepts it.
- [ ] AI provider failures surface as endpoint errors without changing existing task notes.

### Frontend

- [ ] Visual QA: status badge rendering, task drawer, auto-save indicator.
- [ ] PDF spinner → download button transition via WebSocket.
- [ ] Voice-note UI shows recording, processing, draft-ready, accepted, and error states while preserving typed note edits.
- [ ] Translated drafts remain editable before being accepted into diagnostic notes.

---

## Open Questions

1. Should the workshop support partial invoicing (invoice some tasks while others remain in progress)?

---

## References

- ADR-0002: Ledger-Based Inventory — `WORKSHOP_CONSUMPTION` transaction type for parts
- ADR-0003: Fiscal Lock Date — invoice date validated on `COMPLETED → INVOICED`
- ADR-0004: Invoice Snapshotting — workshop invoice snapshots parts + labor fields
- ADR-0005: Deletion Policy — workshop entity deletion rules
- ADR-0006: Form Auto-Save — debounced auto-save for order header, save-on-blur for tasks
- ADR-0007: Async PDF Pipeline — Job Card generation via Playwright/Cloud Tasks
- ADR-0009: Sequential Document Numbering — `WO-2026-XXXX` assigned at creation/intake; invoice `RE-2026-XXXX` at `COMPLETED → INVOICED`
- ADR-0011: Atomic Status Transition Guards — all Workshop Order and Task status transitions use the `updateMany` guard pattern
- ADR-0014: Mechanic Digital Repair Order Tablet RBAC — mechanic tablet execution, restricted projections, and AI voice-note guardrails
- ADR-0019: Workshop Planner Calendar — `SCHEDULED` as a real booking with bay + time window; intake promotes the booking instead of creating a second order. See [Workshop Planner Calendar](2026-08-21-workshop-planner-calendar.md).

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | [Labor Master & Labor Data](https://linear.app/auto-core-platform/project/labor-master-and-labor-data-3f6b9a20628c) |
| Milestone | Existing Implementation |
| Issues | Backfilled Spec |
