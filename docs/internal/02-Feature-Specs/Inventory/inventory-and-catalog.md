---
title: "Inventory & Catalog Management"
date: "2026-04-12"
module: "Inventory"
status: accepted
linear-project: "N/A"
linear-milestone: "N/A"
tags:
  - feature-spec
  - inventory
  - ledger
---

# Inventory & Catalog Management

## Summary

> The Inventory & Catalog module acts as the central hub for parts management. It separates product definitions (`CatalogItem`) from physical stock tracking (`InventoryStock` and `StorageLocation`). To ensure strict audibility, all stock movements are managed through an append-only ledger system (`InventoryTransaction`).

---

## User Stories

- As a **Parts Manager**, I want to **define a centralized catalog of items** so that **I can maintain consistent pricing, SKUs, and brand definitions across all sales and repairs.**
- As an **Inventory Clerk**, I want to **adjust stock levels using a transaction ledger** so that **every physical change to inventory is tied to a reason, user, or source document.**
- As a **Salesperson**, I want to **view available `quantity_on_hand`** so that **I don't sell parts the shop doesn't physically possess.**

---

## Database Impact

### Core Tables

| Table | Purpose | Key Constraints / Notes |
|-------|---------|-------------------------|
| `CatalogItem` | Master definition of a salable/usable part. | Contains pricing, linked generic `Brand`, and `supersession` chains. |
| `StorageLocation` | Physical or logical place where items live. | Supports a hierarchy (`parent_id`). |
| `InventoryStock` | Materialized cache of stock levels. | Unique constraint on `[catalog_item_id, location_id]`. |
| `CatalogItemStockLevel` | Minimum stock and refill quantity of a part at one site. | Unique constraint on `[tenant_id, site_id, catalog_item_id]`. No row without a minimum. |
| `CatalogItemSiteHistory` | Last issue, last receipt and first receipt of a part at one site from before ACP. | Unique constraint on `[tenant_id, site_id, catalog_item_id]`. Written only by the import; no stock movement. |
| `CatalogItemMonthlyHistory` | Quantity sold or used per month from before ACP, net of returns; may be negative. | Unique constraint on `[tenant_id, site_id, catalog_item_id, month]`. `month` is the first day of the month. Written only by the import; no stock movement. |
| `InventoryTransaction` | Immutable append-only ledger of stock movements. | The true source of stock levels. Tied to `TransactionType`. `cost_basis` is stored with 4 decimal places (`Decimal(12, 4)`). Manual `ADJUSTMENT` bookings require `reason` (`StockAdjustmentReason`), `value_source` (`AVG` \| `LAST_EK` \| `MANUAL`), `created_by_user_id`, and are reversed only via `reversal_of_transaction_id` (Gegenbuchung). A manual goods receipt without an entered price stores `value_source` (`AVG` \| `LAST_EK`); it does not count as last purchase price. `posting_date` is the accounting day of a stocktake difference (count date or day of posting, AUT-4893) and empty on all other movements; `createdAt` stays the real time. The stock value of a past day takes rows posted on or before it at their booked value, so it equals the accounting export. |
| `InventoryValuation` | Per-legal-entity moving-average unit cost (`gleitender Durchschnitt`) and valued quantity per article. | Unique constraint on `[tenant_id, legal_entity_id, catalog_item_id]`. Updated in the same DB transaction as `InventoryTransaction` with row locking. |

### Stock limits per site (AUT-3142, AUT-4903)

`CatalogItemStockLevel` holds minimum stock (`min_quantity`) and refill quantity (`refill_to`) per part and site. The refill proposal and the filter "Unter Mindestbestand" read it. There are three ways to write it: the part page, the bulk change in the parts list and the [import `PART_SITE_SETTING`](../Platform/legacy-import.md#stock-limits-per-site-part_site_setting-aut-4903).

- **Shared rules** (`planStockLevel` in `catalog-item-stock-level.ts`): an omitted value keeps the stored one; `null` removes it, and removing the minimum removes both. A refill quantity needs a minimum and is not below it. Parts counted in pieces or sets take whole numbers only. A deactivated part takes no new or different number; unchanged values and removal stay possible.
- **Bulk API:** `POST /api/inventory/stock-levels/bulk` (permission `stock.item.update`, OWNER/ADMIN) with `siteId`, 1 to 500 `itemIds`, `min_stock`, `refill_to` and `dryRun`. The user must be a member of the active site `siteId`; other sites are not touched. The answer counts `created`, `changed`, `removed` and `unchanged` parts and lists refused ones in `failed` with an error code; one refused part does not stop the others. `dryRun` writes nothing and feeds the preview. All changes of one request are written in one transaction.
- **Revision:** bulk change and import also raise `CatalogItem.revision` of each changed part, so an edit page opened before gets `409 CATALOG_ITEM_CHANGED` instead of overwriting the values. `updatedAt` stays as it was. Unchanged parts keep their revision.
- **Audit:** one `CATALOG_ITEM` entry per changed part with site, old and new values.

### Last movement (AUT-4904)

`summarizePartMovements` in `inventory/part-last-movement.ts` is the single rule for "last movement of a part at a site". It joins the ledger with the dates taken over from the old system (`CatalogItemSiteHistory`) and returns last issue, last receipt (the later one of both) and first receipt (the earlier one) as days of the site's time zone. It only reads the ledger.

- **Issue:** `SALE_ISSUE` or `WORKSHOP_CONSUMPTION` below zero. An undone issue keeps its date.
- **Receipt:** `PURCHASE_RECEIPT` above zero and a transfer from another site. Opening stock, moves within the site, corrections and reversals are no receipt.
- **`beforeAcp`:** opening stock is booked or a history row exists. Without a known issue the last issue is then "unknown", not "never".
- **Slow movers** (`workshop/workshop-kpi-slow-movers.ts`): stock without an issue and without a receipt in the last 90 days. The list shows up to 10 parts with a known last issue or none at all, then up to 10 unknown ones, each by stock value. Months without a dates row also make a part older than ACP.
- **Part page:** `GET /api/inventory/:id` returns `movement_summary` for the active site when a history row exists there, with ACP figures and figures from before ACP side by side. Either history table is enough. It has no prices and needs only `stock.read`.
- **ACP quantity per month:** issues minus undone issues and counter returns, in the month they are booked.
- **Known limit:** returns from a credit note are booked as `PURCHASE_RECEIPT`. They count as a receipt and are not deducted from the ACP month.

### Legacy unvalued corrections (AUT-1050, nachbewertet)

Manual `ADJUSTMENT` rows from before AUT-1048 can have `cost_basis = null`. They are revalued by `POST /api/inventory/revalue-unvalued-adjustments` (`{ "dryRun": true | false }`, permission `stock.adjust`, OWNER/ADMIN, tenant and authorized sites only). The original row is never updated.

- **Candidates:** `type = ADJUSTMENT`, `reference_id = 'manual-adjustment'`, `cost_basis = null`, not a reversal, not yet reversed.
- **Pair per original, dated now:** a Gegenbuchung (`reference_id = 'manual-adjustment-reversal'`, `reversal_of_transaction_id` = original, opposite quantity, `cost_basis = null`) plus a new valued `ADJUSTMENT` (`reference_id = 'manual-adjustment-revaluation'`, same quantity as the original). Both rows carry `note = 'nachbewertet'`, `created_by_user_id = null` and one shared `movement_group_id`. Net quantity on hand is unchanged; Lagerwert moves only by the new valued row. The Gegenbuchung keeps the null cost and only undoes what the original did to the moving-average pool: unwinding an unvalued inbound changes nothing (it never entered the pool); unwinding an unvalued outbound puts its quantity back at the average the article had before the run (it already left the pool), so the new valued row removes it once; without a prior average nothing goes back, because the outbound removed nothing. Each batch books every Gegenbuchung first, then the valued inbounds, then the valued outbounds, so every Gegenbuchung sees the pool as it was before the run and an article without a prior average is opened before it is reduced. Result: a revalued outbound that was already in the pool leaves `valued_quantity` and `average_unit_cost` unchanged when the unit cost equals the current average; a revalued inbound adds its quantity to `valued_quantity` (4 → 5 at 4.5 in scenario 1). The valuation backfill recognises the Gegenbuchung by `note = 'nachbewertet'` + `reversal_of_transaction_id` + `cost_basis = null`, so a replay ends at the same pool.
- **Unit cost:** decided under the valuation lock: each batch locks its articles' `InventoryValuation` rows first, so a concurrent receipt waits and the booked average is the one the rows are valued against. AUT-1048 order: current `InventoryValuation.average_unit_cost` of the location's legal entity (`AVG`), else `InventoryValuationService.resolveLastEk` (`LAST_EK`). No value: the original is listed under `gaps` and nothing is booked.
- **Idempotent:** an original reversed by a `nachbewertet` Gegenbuchung is reported as `alreadyRevalued`, any other reversal as `alreadyReversed`; neither is booked again. The unique `(tenant_id, reversal_of_transaction_id)` blocks a concurrent second pair.
- **Batches:** up to 100 originals per database transaction; one article's originals are never split across batches (an article with more than 100 gets a batch of its own). A failure rolls back its whole batch (no partial pair); batches committed before it stay complete and are skipped on the next run.
- **Audit:** one `AuditLog` per pair, `actor_type = MIGRATION`, `source = 'inventory.adjustment_revaluation'`.
- **Periods:** the new rows are dated at run time, never back-dated into an exported period.
- **Execution:** QA only. Production needs Dejan's explicit OK first; see [the runbook](../../05-Runbooks/aut-1050-revalue-unvalued-adjustments-runbook.md).

### Supplier bill revaluation (AUT-3275)

- Posting a supplier bill books the difference between its price and the price the goods were received at. The share of the delivered units still valued (`min(billed, valued_quantity)`) changes the average; the rest is stored as `price_difference_amount` (expense). A complained price is left out. Issued stock and margins are not changed afterwards.
- Goods that arrive after the bill: at posting their difference is a price difference; the line keeps what was booked per unit (`booked_unit_difference`). Each receipt then adds a row that takes the difference to the price it actually booked into stock and clears the booked price difference. Bills posted before AUT-3275 have no such value and are not revalued, also when their goods arrive later. Reversal rows share the remaining stock, newest row first. The freight switch as set at that moment applies.
- Freight and packaging lines (`cost_type = FREIGHT` or `PACKAGING`, no order line) are split by goods value over the order lines when the legal entity has `freight_in_inventory_cost` (default on).
- Cancelling the bill or a counter-entry adds reversal rows; what is no longer in stock goes to the price difference. The valuation backfill replays the rows at `after_booking_seq`.
- The price difference is recorded in ACP only; the accounting export books supplier bills as expense and is unchanged.

### Deletion Policy Impact

> Governed by `docs/deletion-policy.md`.
- `InventoryTransaction`: **Forbidden**. Under no circumstances can a transaction be updated or deleted (enforced by DB trigger `inventory_transactions_immutable`; exceeds 7-year minimum in BAO § 132 / UGB § 212). Adjustments are reversed only by a counter-booking (`POST /api/inventory/transactions/:transactionId/reverse`).
- `InventoryStock`: **No**. Derived operational cache; managed by ledger operations.
- `InventoryValuation`: **No**. Derived per-legal-entity valuation state; managed atomically by ledger operations.
- `InventoryRevaluation`: **No**. Value-only booking of a supplier bill; undone by a reversal row.
- `CatalogItem`: **Conditional**. Deactivate (`POST /api/inventory/:id/deactivate`) is the normal path: without stock the part leaves search and pickers; with stock it stays sellable as "Auslaufteil" but cannot be ordered (direct goods receipt stays possible). Hard delete only for a part that was never booked, ordered or used on a document (AUT-3143).
- `StorageLocation`: **Conditional (soft delete)**. Allow only when no child locations and no stock exists. Soft-delete via `deletedAt` timestamp.

---

## State Machine & Transitions

Inventory uses a `TransactionType` enum to classify mutations (authoritative list from ADR-0002):

| TransactionType | Signed Qty | Description |
|----------------|-----------|-------------|
| `RECEIPT` | + | Goods received against a `PurchaseOrderItem` |
| `SALE` | − | Stock deducted when a `SalesOrder` transitions to `INVOICED` |
| `ADJUSTMENT` | +/− | Manual correction (cycle counts, shrinkage, write-offs) |
| `TRANSFER_OUT` | − | Stock moved out of a source `StorageLocation` |
| `TRANSFER_IN` | + | Stock moved into a destination `StorageLocation` |
| `RETURN` | + | Customer returns goods to stock |
| `WORKSHOP_CONSUMPTION` | − | Parts consumed by a `WorkshopTask` |

**Multi-location transfers** use paired `TRANSFER_OUT` + `TRANSFER_IN` transactions in a single atomic `prisma.$transaction`. Stock is never "in transit" at the database level.

**Negative stock** is allowed. A negative `quantity_on_hand` signals the procurement team to investigate, rather than blocking real-world operations (see ADR-0002 §4).

*Invariant:* Developers cannot mutate `InventoryStock.quantity_on_hand` directly. They must use the backend `ledger.service.ts` to post a transaction, which atomically creates the `InventoryTransaction` and updates the cache within a `prisma.$transaction`.

---

## UX Compliance

### Layout & Actions
- [x] Page-level actions (`+ Catalog Item`, `+ Location`) are **top-right aligned**.
- [x] Top-left reserved for breadcrumbs.

### List Pages
- [x] Catalog List includes global search spanning SKU, name, and brand.
- [x] Inventory Ledger page is strictly read-only, showing a chronological feed of transactions.

### Real-Time Sync
- [x] `CatalogItem` mutations emit socket events (entity type `CATALOG_ITEM` in ADR-0001's `SUPPORTED_ENTITY_TYPES`).
- [x] Frontend `dashboard-entity-map.ts` maps `CATALOG_ITEM` → `['dashboard-widget-data', 'inventory']`.

> Note: `InventoryStock` is not a directly supported real-time entity. Stock changes are reflected through `CatalogItem` query invalidation, since stock data is fetched alongside catalog item details.

---

## Testing Plan

### Backend E2E

- [ ] Happy-path: Create CatalogItem → Receive stock via PO receipt (`RECEIPT`) → Verify `quantity_on_hand` increment.
- [ ] `SALE` transaction decrements stock correctly.
- [ ] `ADJUSTMENT` can add or subtract stock.
- [ ] `TRANSFER_OUT` + `TRANSFER_IN` pair executes atomically.
- [ ] Negative stock is allowed (not rejected).
- [ ] Direct `InventoryStock.quantity_on_hand` mutation is blocked by service architecture.
- [ ] Fiscal lock date validation on `InventoryTransaction.transaction_date`.

### Frontend

- [ ] Visual QA: Catalog list search across SKU/name/brand, ledger chronological view.
- [ ] Stock quantity updates reflect after WebSocket event.

---

## Open Questions

1. Should `INITIAL_BALANCE` be a supported `TransactionType` for system setup / data migration, or is `ADJUSTMENT` sufficient?
2. Is an archival strategy needed for the `InventoryTransaction` table at current data volumes?

---

## References

- ADR-0002: Ledger-Based Inventory — authoritative TransactionType taxonomy and eager cache model
- ADR-0003: Fiscal Lock Date — `InventoryTransaction.transaction_date` is validated against the lock date
- ADR-0005: Deletion Policy — `InventoryTransaction` is Forbidden, `InventoryStock` is No, `CatalogItem` is No (current API)

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | None (Retroactive Documentation) |
| Milestone | Existing Implementation |
| Issues | Backfilled Spec |
