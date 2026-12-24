---
title: "Loaner vehicles (Ersatzmobilität)"
date: "2026-10-02"
module: "Workshop"
status: implemented
tags: [feature-spec, workshop, loaner]
---

# Loaner vehicles (Ersatzmobilität)

## Summary

The pilot customer offers replacement mobility during repairs. This feature tracks a dedicated loaner fleet (normal `Vehicle` rows; `inventory_role` unchanged), bookings linked to customers and optional workshop orders, and hand-over/return protocol fields (odometer, fuel, damage notes, licence check).

## Database

Expand-only migration `20261002160000_loaner_vehicles`:

- `loaner_vehicles` — fleet entry per tenant/site/vehicle; `LoanerVehicleStatus`
- `loaner_bookings` — reservations and hand-over/return; `LoanerBookingStatus`
- Exclusion constraint on overlapping `RESERVED`/`HANDED_OVER` bookings per loaner (btree_gist + `tsrange`)
- `vehicles` tenant composite unique `(tenant_id, id)` for tenant-safe FKs

Registered in tenant-restore manifest.

## API

- `GET/POST/PATCH/DELETE /api/workshop/loaner-vehicles`
- `GET /api/workshop/loaner-vehicles/availability`
- `GET/POST/PATCH /api/workshop/loaner-bookings`
  - `from`/`to` match the real hand-over to return (open loans until now); a booking never handed over matches by its planned period (AUT-3984)
- `POST .../cancel`, `.../hand-over`, `.../return`
- Return plausibility (AUT-3978): more than 1,000 km per started loan day needs `confirmOdometerJump`. `GET /workshop/loaner-vehicles/:id/last-return` and `POST /workshop/loaner-bookings/:id/return-correction` (permission `loaner.booking.return`) correct only the newest return; old values go into the booking note and the audit log, order fee lines are never touched.
- `GET /api/workshop/loaner-bookings/overdue`
- Workshop order detail includes optional `loanerBooking` summary.

RBAC: write — `OWNER`/`ADMIN`/`SALES`; read — every role except `TECH`; driver records — `OWNER`/`ADMIN` only.

## UI

- **Ersatzfahrzeuge** list page with fleet table, booking timeline, dialogs, overdue badge
- „Frei von … bis …“ above the fleet (quick picks Heute, Morgen, 2 Tage): free vehicles come first with „Buchen“; the period prefills the booking dialog
- Status filter Frei / Beim Kunden / Überfällig / In Werkstatt in `?state=`. „Frei“ means free in the searched period, without one free right now
- Week view (vehicle × 7 days from today or the searched start): a bar per booking, a click on a free day opens the booking for 08:00–18:00. An overdue car stays blocked
- Workshop order chip with link
- Print protocol page (`/workshop/loaner-bookings/:id/print`) — no new PDF engine
- “Wer hatte den Wagen?” (`/workshop/loaner-vehicles/who-had`): number plate, date and time (Europe/Vienna) → customer with address, real times, protocol; printable; loan history as CSV (AUT-3984)

## Loaner cost that is on no order (AUT-3985)

- The return stores the amount on the booking (`fee_*` columns, migration `20261228110000_aut3985_loaner_open_fees`). It goes onto the workshop order when one is linked and still billable.
- Otherwise it is listed under "Noch zu verrechnen" until it is invoiced or waived with a reason: `GET /api/workshop/loaner-fees`, `POST .../:id/invoice` (counter-sale order plus invoice draft, once per booking), `POST .../:id/waive`.
- Invoicing and waiving need `sales.order.invoice`; goodwill and manufacturer cost can only be waived.
- The cost includes VAT (AUT-3986). The sales order line stores net; the invoice draft gets the gross unit price, so it charges the listed amount to the cent.
- A removed order line, a cancelled order or a discarded draft reopens the cost. A cancelled counter-sale order is not reused; invoicing creates a new one. Returns recorded before this change are not listed.
- While the car is out, the workshop order can be linked or changed (same customer only).

## Out of scope

Rental contracts and recurring rental billing, insurance telematics, customer self-service booking.

## Testing

Unit, e2e (overlap concurrency, tenant/site isolation, return validation), Playwright mocked smoke.
