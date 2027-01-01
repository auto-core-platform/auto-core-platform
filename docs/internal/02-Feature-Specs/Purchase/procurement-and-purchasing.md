---
title: "Procurement & Purchase Orders"
date: "2026-04-12"
module: "Purchase"
status: accepted
linear-project: "N/A"
linear-milestone: "N/A"
tags:
  - feature-spec
  - purchase
  - procurement
---

# Procurement & Purchase Orders

## Summary

> The Procurement module (Purchase) manages the lifecycle of acquiring goods from external vendors. It tracks Purchase Orders (intent to buy), receives goods into the Inventory Ledger, and processes Purchase Invoices (vendor bills) for accounting. It ensures that inventory is never blindly increased without a traceable receipt.

---

## User Stories

- As a **Procurement Manager**, I want to **draft and send Purchase Orders** so that **I can establish a formal commitment with a vendor for required parts.**
- As a **Receiving Clerk**, I want to **log goods receipts against an open Purchase Order** so that **the system accurately adds the received items to my `InventoryStock` cache via the ledger.**
- As an **Accounts Payable Clerk**, I want to **create a Purchase Invoice from received items** so that **I can schedule payment to the vendor.**

---

## Database Impact

### Core Tables

| Table | Purpose | Key Constraints / Notes |
|-------|---------|-------------------------|
| `Vendor` | Master data for external suppliers. | Links to supported `Brands`. |
| `PurchaseOrder` | Header document representing an order. | Linked to a `Vendor`. Dictates overall `status`. |
| `PurchaseOrderItem` | Line item for an expected part. | Tracks `quantity`, `quantity_received`, and `quantity_invoiced`. Links to `CatalogItem`. |
| `PurchaseInvoice` | Vendor bill for received goods. | Linked to `Vendor`. |
| `PurchaseInvoiceLine`| Specific charges on a bill. | Optionally linked back to a `PurchaseOrderItem` to track billing completeness. |

### Deletion Policy Impact

> Governed by `docs/deletion-policy.md`.
- `Vendor`: **Blocked (Conditional)**. Cannot delete if tied to any `PurchaseOrder` or `PurchaseInvoice`.
- `PurchaseOrder`: **Draft-only**. Can be deleted only in `DRAFT` status (cascades to `PurchaseOrderItem`). Blocked if `status > DRAFT` or if any `quantity_received > 0`.
- `PurchaseOrderItem`: **No direct delete**. Managed by parent `PurchaseOrder` lifecycle.
- `PurchaseInvoice`: **Forbidden**. Finalized accounting documents cannot be deleted. Use status lifecycle (`DRAFT → POSTED → PAID`).
- `PurchaseInvoiceLine`: **No direct delete**. Managed by parent `PurchaseInvoice` lifecycle.

---

## State Machine & Transitions

### Purchase Order Status (`PurchaseOrderStatus`)
1. **`DRAFT`**: Being built. Not yet active.
2. **`SENT`**: Electronically transmitted or emailed to the vendor. Waiting for goods.
3. **`PARTIAL`**: Some, but not all, items have been received (i.e., `quantity_received < quantity`).
4. **`COMPLETED`**: All items received (`quantity_received >= quantity`). Order closed.

### Purchase Invoice Status (`PurchaseInvoiceStatus`)
1. **`DRAFT`**: Bill being manually keyed in.
2. **`POSTED`**: Locked and pushed to accounting/finance. Modifying requires a credit note.
3. **`PAID`**: Marking the payable cycle as complete.

*Invariant:* When moving from `DRAFT` to `POSTED`, the **posting date** is checked against the lock date (the latest one of the bill's legal entities).

### Cost type of supplier credits (AUT-4885)

A supplier credit has a cost type like a bill line (`VendorCreditNote.cost_type`); it decides the expense account in the DATEV and RZL export. `creditCostType` (`purchase/vendor-credit-cost-type.ts`) is the only place that reads it. First match wins:

1. The user's pick (`cost_type_chosen`), also "no cost type".
2. Linked to a supplier return: parts.
3. Linked to a bill: the bill's cost type at the tax code and VAT rate of the credit, stored when the credit is recorded. Several: the one with the largest amount is proposed. Order lines are parts, rounding lines do not count, a car has no cost type. While a car price on the bill is complained, "no cost type" is proposed, so the credit ends where the disputed difference is.
4. Otherwise the default expense account.

Credits recorded before AUT-4885 follow their bill only when its lines at that rate have exactly one account; else the default account. A derived cost type is not part of the export hash, so exported credits do not look changed.

`PATCH /vendor-credit-notes/:id/cost-type` changes it until an export run holds the credit (`VENDOR_CREDIT_NOTE_EXPORTED`); a withdrawn run does not count.

### Posting date of bills and supplier credits (AUT-4613)

`posting_date` (day) exists on `PurchaseInvoice` and `VendorCreditNote`. Rows without it (older records) are read as dated on the bill or credit date.

- Default: the bill date; if that is locked, the first open day, shown with a note ("Jänner ist abgeschlossen, Buchung am 01.02."). Another open day can be chosen. A posting through the API without a posting date gets the same default.
- Never before the bill date (400 `PURCHASE_POSTING_DATE_BEFORE_DOCUMENT_DATE`); never a locked day (422 `FISCAL_PERIOD_LOCKED`).
- Lock date and the period of the accounting export follow the posting date. Due date, cash discount and duplicate check follow the bill date.
- Cancelling a bill in a locked period keeps the counter-entry in an open period.
- Input VAT: ACP uses the posting month (§ 15 (1) no. 1 UStG DE, § 12 (1) no. 1 UStG AT). This is a tax question for the adviser review (AUT-4493).
- `GET /api/purchase-invoices/posting-lock` returns the lock day the form uses.

---

## Goods receipt reversal and correction (AUT-3287)

- A whole receipt can be taken back with a mandatory reason (`POST /api/purchase-orders/:id/receipts/:receiptId/reverse`). Stock (negative `PURCHASE_RECEIPT` ledger rows at their own cost), received quantity, order status, parts reservations and the job tote change in one transaction.
- Refused when the receipt is already reversed, the order is cancelled, the goods are billed, or they are consumed, reserved elsewhere or moved. Receipts booked before this change have no ledger link and cannot be reversed (no backfill).
- Delivery note number, receipt date (not in the future) and note can be corrected afterwards (`PATCH .../receipts/:receiptId`); the order history logs old and new value.
- Both need the permission to receive goods (`purchase.order.receive`).

## Receiving with scanner and across orders (AUT-3300)

- The receive dialog has a scan/search field: Enter on an exact SKU or EAN counts the line up by 1; typing filters the lines and keeps entered quantities.
- Every plain-stock line shows its target bin: the article's default bin in the chosen warehouse, else the general bin `<code>-GEN`. The receipt books free stock to the shown default bin (`locationId`).
- `/purchase-orders/delivery` books one delivery across several orders of one supplier: `POST /api/purchase-deliveries`, one transaction, one delivery note, one receipt per order, `Idempotency-Key` supported. Needs `purchase.order.receive`; all reads are scoped to tenant and active site.

## Cars on a supplier bill (AUT-4881)

- A bill line can name one received car purchase (`PurchaseInvoiceLine.vehicle_purchase_id`) of the same supplier and company that is not paid, exported or billed otherwise. A car is named by one posted bill only; the line has no cost type and a positive quantity.
- The VAT of the line follows the tax basis of the purchase: the standard rate for shown VAT, else 0 %; tax code `INTRA_COMMUNITY` for a tax-free car from the EU, else `DOMESTIC`. A purchase without a tax basis is answered first.
- Posting compares the net amount of the line with the purchase price (gross in the database, net part at the rate of the line). Higher or lower: accept or complaint, as in "Rechnung abgleichen". One click links only a line with the purchase price or without a price. An accepted difference is booked in the vehicle ledger with `purchase_invoice_id`; cancelling or counter-booking the bill takes it back.
- Export: the linked line goes to the vehicle stock account (or the trade-in account, by the rule of the car purchase). The purchase and its accepted difference are then left out, so the car is booked once. A complained difference stays on the default expense account, where the expected supplier credit (or the bill for the rest) goes; stock gets the received price.
- Supplier and number match a car purchase but no line names it: blocker `VEHICLE_PURCHASE_NOT_LINKED`. A posted bill is frozen, so it is cancelled, copied as a draft, linked and posted again.

## Collective supplier bill (AUT-4880)

- The receipt picker of the bill form has a day "Lieferungen bis". `GET /api/vendors/:vendorId/unbilled-receipts` returns all rows as before, each with its `deliveries` (not reversed receipts, oldest first) and `quantityBilledElsewhere`; the form limits them to the day (`delivered-until.ts`).
- Complained units that count as received belong to the delivery of their receipt; units kept open for a redelivery only once they are accepted.
- Other bills use up goods without a delivery day first, then the oldest deliveries.
- Goods received without a receipt document have no day: they stay listed for any day, marked "Lieferdatum unbekannt", and "Alle übernehmen" leaves them out, like goods that are only ordered. For an order already on the bill, both have a checkbox of their own below the order.
- While the text of the day is not a real date, no goods can be taken; saving the bill is not blocked.
- "Alle übernehmen" follows the day and the order/delivery note filter, keeps lines that are already on the bill, and saves once.

## UX Compliance

### Layout & Actions
- [x] Page-level actions (`+ Purchase Order`, `+ Purchase Invoice`) are **top-right aligned**.
- [x] Top-left reserved for breadcrumbs / title / vendor name.

### List Pages
- [x] Create button format: `+ Purchase Order`, `+ Vendor`.
- [x] Search bar searches across all visible columns (vendor name, PO number, status).
- [x] Sortable column headers via `DataTable` / `DataTableColumnHeader`.
- [x] Status cells use shared `StatusBadge` component.
- [x] Row click opens detail view.

### Form Handling
- [x] Complex documents like `PurchaseBillForm` require the **debounced auto-save (750 ms)** pattern (ADR-0006 Pattern 1).
- [x] Vendor inline edits (notes, contact info) use **save-on-blur** via `InlineEdit` (ADR-0006 Pattern 2).

### Component Design

| Component | Location | Purpose |
|-----------|----------|---------|
| `PurchaseOrderList` | `src/pages/purchase/` | DataTable of all purchase orders. |
| `PurchaseOrderDetails` | `src/pages/purchase/` | PO editing with receiving workflow. |
| `PurchaseBillForm` | `src/pages/purchase/` | Purchase invoice creation with auto-save. |
| `VendorCombobox` | `src/components/purchase/` | Searchable vendor selector dropdown. |
| `VendorDialog` | `src/components/purchase/` | Quick-create vendor modal. |

### Real-Time Sync

- [x] `PurchaseOrder` mutations emit socket events (`PURCHASE_ORDER` in `SUPPORTED_ENTITY_TYPES`).
- [x] `PurchaseInvoice` mutations emit socket events (`PURCHASE_INVOICE` in `SUPPORTED_ENTITY_TYPES`).
- [x] `Vendor` mutations emit socket events (`VENDOR` in `SUPPORTED_ENTITY_TYPES`).
- [x] Frontend `dashboard-entity-map.ts` maps each to respective query key invalidation.

---

## Testing Plan

### Backend E2E

- [ ] Happy-path: Create PO → Add items → Send → Receive partial → Receive remaining → Verify status transitions (`DRAFT → SENT → PARTIAL → COMPLETED`).
- [ ] Each receipt creates a `RECEIPT`-type `InventoryTransaction` and increments stock.
- [ ] Cannot delete PO outside `DRAFT` status.
- [ ] PurchaseInvoice `DRAFT → POSTED` validates its posting date against the fiscal lock date (ADR-0003, AUT-4613).
- [ ] PurchaseInvoice line items snapshot `unit_cost` and `item_name` (ADR-0004).

### Frontend

- [ ] Visual QA: PO list, receiving workflow, purchase bill auto-save.
- [ ] StatusBadge renders correctly for all PO and PI statuses.

---

## Open Questions

1. Should a `PurchaseOrder` support partial invoicing (some items invoiced, others not)?
2. Is a goods return (return-to-vendor) workflow needed?

---

## References

- ADR-0002: Ledger-Based Inventory — `RECEIPT`-type transactions for goods receipt
- ADR-0003: Fiscal Lock Date — `PurchaseInvoice.posting_date` validated on `DRAFT → POSTED`
- ADR-0004: Invoice Snapshotting — `PurchaseInvoiceLine` snapshots `unit_cost` and `item_name`
- ADR-0005: Deletion Policy — Draft-only for PO, Forbidden for PurchaseInvoice
- ADR-0006: Form Auto-Save — debounced auto-save for PurchaseBillForm
- ADR-0011: Atomic Status Transition Guards — PO and PurchaseInvoice status transitions use the `updateMany` guard pattern

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | None (Retroactive Documentation) |
| Milestone | Existing Implementation |
| Issues | Backfilled Spec |
