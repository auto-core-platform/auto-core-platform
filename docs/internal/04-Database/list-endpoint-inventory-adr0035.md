---
title: "List endpoint inventory (ADR-0035 pilot)"
date: "2026-11-05"
status: draft
tags: [platform, tables, adr-0035]
---

# List endpoint inventory (ADR-0035 pilot)

Rollout step 1 from [concept-list-scrolling](../00-Inbox/concept-list-scrolling.md) §7. Cursor mode is **opt-in** (`pagination=cursor` or `cursor` query param). Offset contracts stay default.

## Pilot endpoints (LF 10a)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default limit cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/vehicle-stock` | `make`, `model`, `year`, `vin`, `plate`, `color`, `stock_status`, `updatedAt` | yes | yes | 50 | `GET /api/vehicle-stock/capped-count` |
| `GET /api/inventory` | `sku`, `name`, `price` (`retail_price`) | yes | yes | 100 (default page size 10) | `GET /api/inventory/capped-count` |

## Invoice wave (AUT-891)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/sales/invoices?pagination=cursor` | `invoice_number` (nullable, drafts last), `date` (default, newest first) | yes | yes | 25 / 100 | `GET /api/sales/invoices/capped-count` |

Offset-style (unpaged array) response stays for every request without `pagination=cursor` / `cursor`. Customer name (relation), status and total are **not** approved for cursor paging and keep the unpaged list in the browser. Search (cursor and count): invoice number (contains), customer first/last/company name (all words must match), status. Permission: `invoice.read` (TECH gets 403). The list stays tenant-wide as before; the cursor is additionally bound to the session's active site. Indexes: migration `20261106120000_aut891_invoice_list_cursor_indexes`. Plans: [aut891-invoice-list-explain-evidence.md](./aut891-invoice-list-explain-evidence.md).

Offset removal for invoices: **not yet.** The unpaged array is still the data source of the customer, status and total sorts, so the endpoint keeps it.

## Workshop orders (AUT-956)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/workshop/orders?pagination=cursor` | `createdAt` (default, newest first; `id` tiebreaker in the same direction) | yes | yes | 50 / 100 | `GET /api/workshop/orders/capped-count` |

The offset contract (`page` / `pageSize`, `{ data, meta: { total, page, pageSize, pageCount } }`) stays the default and is unchanged. `order_number` and `status` stay offset (no plan evidence yet); the relation sorts `customer` and `vehicle` stay offset. In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`. Visibility is the offset resolver (`buildWorkshopOrderListWhere`): tenant, active site, search (order number, id, customer name, vehicle make / model / plate / VIN) and the `customerId` + live-status restriction. The cursor binds tenant, active site, sort, direction and the hash of search and `customerId`. Scope Context (ADR-0038) is required on list and count from the first release: missing header 428 `CONTEXT_REQUIRED`, stale or foreign context 412 `CONTEXT_MISMATCH`, checked in one REPEATABLE READ snapshot with the data read. Permission: `workshop.order.read` (TECH gets 403). `createdAt` is `timestamp(3)` on QA; the cursor carries UTC ISO with milliseconds. Index: migration `20261113120000_aut956_workshop_orders_cursor_index`. Plans: [aut956-workshop-orders-explain-evidence.md](./aut956-workshop-orders-explain-evidence.md).

## Workshop estimates (AUT-959)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/workshop/estimates?pagination=cursor` | `sent_at` (default, newest sent first, `NULLS LAST`; `id` tiebreaker in the same direction) | yes | yes | 50 / 100 | `GET /api/workshop/estimates/capped-count` |

The legacy AUT-795 Load more contract (`pageSize`, legacy `cursor`, `{ data, meta: { page_size, next_cursor } }`) stays when `pagination=cursor` is omitted (used for relation/computed sorts `estimate_number`, `order_number`, `customer_name`, `vehicle_plate`, `status`, `valid_until`, `total_gross`). In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`. Visibility matches `buildSiteEstimateVersionsPageWhere`: tenant, active site (`estimate.site_id`), `customerId`, `orderId`, `status` (or `excludeSuperseded: true`), `sentFrom` / `sentTo` (site-local), plus `search` across estimate number, work order number, customer name, and vehicle plate. The cursor binds tenant, active site, sort, direction, and the filter hash. Scope Context (ADR-0038) is required on cursor list and count from day one (428 `CONTEXT_REQUIRED`, 412 `CONTEXT_MISMATCH`, REPEATABLE READ snapshot). Permission: `workshop.estimate.read` (TECH gets 403). Index: migration `20261203120000_aut959_workshop_estimate_versions_cursor_index`. Plans: [aut959-workshop-estimates-explain-evidence.md](./aut959-workshop-estimates-explain-evidence.md).

## Credit notes and incoming bills (AUT-960)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/credit-notes?pagination=cursor` | `createdAt` (default, newest first), `date`; `id` tiebreaker in the same direction | yes | yes | 50 / 100 | `GET /api/credit-notes/capped-count` |
| `GET /api/purchase-invoices?pagination=cursor` | `due_date` (default, earliest first), `invoice_date`, `createdAt`, `vendor_invoice_number`; `id` tiebreaker in the same direction | yes | yes | 50 / 100 | `GET /api/purchase-invoices/capped-count` |

The offset contracts (`page` / `limit` on credit notes, `page` / `pageSize` / `sortBy` / `order` on incoming bills, `{ data, meta: { total, page, pageSize, pageCount } }`) stay the default and are unchanged. Credit-note `credit_number` (nullable) and incoming-bill `status` and `total_amount` stay offset. In cursor mode `page` returns 400 `LIST_CURSOR_PARAM_FORBIDDEN` on credit notes. Visibility is the offset resolver: credit notes by tenant, active site, `search` (credit number, reason) and `originalInvoiceId`; incoming bills by tenant, `vendorId` and `status` (incoming bills have no site column, so the active site only binds the cursor). The cursor binds tenant, active site, sort, direction, the filter hash and the Scope Context digest. Scope Context (ADR-0038) is required on list and count from the first release: missing header 428 `CONTEXT_REQUIRED`, stale or foreign context 412 `CONTEXT_MISMATCH`, checked in one REPEATABLE READ snapshot with the data read. An unknown incoming-bill `status` returns 400 `LIST_STATUS_INVALID`. Permissions: `credit_note.read` (site, `site_membership`; TECH gets 403) and `purchase.invoice.read` (site; TECH gets 403). No new error codes. Indexes: migration `20261204170000_aut960_credit_notes_purchase_invoices_cursor_indexes`. Plans: [aut960-credit-notes-purchase-invoices-explain-evidence.md](./aut960-credit-notes-purchase-invoices-explain-evidence.md).

## Purchase orders and suppliers (AUT-961)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/purchase-orders?pagination=cursor` | `createdAt` (default, newest first), `order_number`; `id` tiebreaker in the same direction | yes | yes | 50 / 100 | `GET /api/purchase-orders/capped-count` |
| `GET /api/vendors?pagination=cursor` | `name` (default, A to Z), `createdAt`; `id` tiebreaker in the same direction | yes | yes | 50 / 100 | `GET /api/vendors/capped-count` |

The offset contracts (`page` / `pageSize` / `sortField` / `sortDirection`, `{ data, meta: { total, page, pageSize, pageCount } }`) stay the default and are unchanged. Purchase order `status` and the vendor name (relation) and supplier `email` and `account_number` sorts stay offset. In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`. Visibility is the offset resolver: purchase orders by tenant, active site, `status` (`open` is draft, sent and partial; `all` is no filter) and `search` (order number, supplier name, part number of a line; the offset pages use the same condition, AUT-3295); suppliers by tenant and `search` (name, email, account number). The cursor binds tenant, active site, sort, direction, the filter hash and the Scope Context digest. Scope Context (ADR-0038) is required on list and count from the first release: missing header 428 `CONTEXT_REQUIRED`, stale or foreign context 412 `CONTEXT_MISMATCH`, checked in one REPEATABLE READ snapshot with the data read. Permissions: `purchase.order.read` (site; TECH gets 403) and `vendor.read` (tenant; TECH gets 403). No new error codes in cursor mode; an unknown purchase order `sortField` in offset mode returns 400 `LIST_SORT_UNSUPPORTED`. Indexes: migration `20261205120000_aut961_purchase_orders_vendors_cursor_indexes`. Plans: [aut961-purchase-orders-vendors-explain-evidence.md](./aut961-purchase-orders-vendors-explain-evidence.md).


## Stocktakes (AUT-2135)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/inventory-counts?pagination=cursor` | `createdAt` (default, newest first; `id` tiebreaker in the same direction) | yes | yes | 50 / 100 | `GET /api/inventory-counts/capped-count` |

The unpaged array (newest 200, no filters) stays when `pagination=cursor` is omitted; the web list no longer uses it. In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`. Visibility: tenant and active site, plus `search` (stocktake number, description; contains, case-insensitive), `status` and the stocktake-date (Stichtag) range `effectiveFrom` / `effectiveTo` (inclusive). The cursor binds tenant, active site, sort, direction, the filter hash and the Scope Context digest. Scope Context (ADR-0038) is required on list and count from the first release: missing header 428 `CONTEXT_REQUIRED`, stale or foreign context 412 `CONTEXT_MISMATCH`, checked in one REPEATABLE READ snapshot with the data read. Permission: `stock.count.read` (site; TECH gets 403 on list and count). No new error codes. Sorting is fixed to newest first; the existing `(tenant_id, site_id, status)` index serves the status filter. No migration.

## Tyre storage (AUT-962)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/tyre-sets?pagination=cursor` | `updatedAt` (default, last changed first); `id` tiebreaker in the same direction | yes | yes | 50 / 100 | `GET /api/tyre-sets/capped-count` |

The offset contract (`page` / `pageSize`, `{ data, meta: { total, page, pageSize, pageCount } }`) stays the default and is unchanged; the offset list has no client sort. In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`. Visibility is the offset resolver: tenant, active site and the filters `customerId`, `vehicleSearch` (plate, VIN), `locationId`, `season`, `status` (`ON_VEHICLE` includes legacy `RETURNED`) and `dueFrom` / `dueTo`; rows carry the latest measurement as in the offset list. The cursor binds tenant, active site, sort, direction, the filter hash and the Scope Context digest. Scope Context (ADR-0038) is required on list and count from the first release: missing header 428 `CONTEXT_REQUIRED`, stale or foreign context 412 `CONTEXT_MISMATCH`, checked in one REPEATABLE READ snapshot with the data read. Permission: `tyre.set.read` (site; TECH gets 403 on list and count). `due-for-swap`, `by-customer` and `by-vehicle` are unpaged and stay as they are. No new error codes. Index: migration `20261205140000_aut962_tyre_sets_cursor_index`. Plans: [aut962-tyre-storage-explain-evidence.md](./aut962-tyre-storage-explain-evidence.md).

## Warranty due, Pickerl due, loaners and pick list (AUT-963)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/vehicle-stock/gewaehrleistung-due?endsWithinDays=…&pagination=cursor` | `gewaehrleistung_ends_on` (default, soonest end first; `id` tiebreaker in the same direction) | yes | yes | 50 / 100 | `GET /api/vehicle-stock/gewaehrleistung-due/capped-count` |

**Shipped: warranty due (Gewährleistung).** The unpaged contract (`{ data, meta: { total, page: 1, pageSize, pageCount } }`, `gewaehrleistung_ends_on ASC, id ASC`) stays the default and is unchanged, including the MCP read. In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`; any other `sortField` returns 400 `LIST_CURSOR_SORT_UNSUPPORTED`. Visibility is the unpaged resolver (`gewaehrleistungDueWhere`): tenant, active site, invoiced consumer sales whose base period ends inside the window (`endsWithinDays` 30, 60 or 90, counted from the Vienna day). The cursor binds tenant, active site, sort, direction, the window and the Scope Context digest. `gewaehrleistung_ends_on` is a calendar date (`@db.Date`); the cursor carries it as UTC ISO, so tied end days round-trip under a non-UTC runtime. Scope Context (ADR-0038) is required on list and count from the first release: missing header 428 `CONTEXT_REQUIRED`, stale or foreign context 412 `CONTEXT_MISMATCH`, checked in one REPEATABLE READ snapshot with the data read. Permission: `vehicle_stock.gewaehrleistung.read` (site; TECH gets 403 on list and count). No new error codes. Index: migration `20261207120000_aut963_gewaehrleistung_due_cursor_index`. Plans: [aut963-gewaehrleistung-due-explain-evidence.md](./aut963-gewaehrleistung-due-explain-evidence.md).

**Skipped sub-steps (justified; they stay as they are):**

| List | Decision | Why |
| --- | --- | --- |
| Pick list (`useWorkshopPickList`) | skipped | There is no workshop pick-list endpoint: the hook pages `/api/workshop/orders` in blocks of 100 and filters in the browser (UI audit `05b2b2b8`). The prerequisite is its own ticket, AUT-2051; a cursor needs that endpoint first. The orders list itself is already cursor-capable (AUT-956). |
| Pickerl due (`GET /api/vehicles/pickerl-due`, `vehicle.pickerl.read`, tenant) | skipped, stays offset | The list is computed: due month and status come from inspection records and the first registration in code (`attachPickerlDue`), the status and contacted filters run after that, and the order is the computed rank (overdue, due soon, OK, unknown) then due month. None of it is a column on the row, so no keyset exists without moving the Pickerl rule sets into SQL. ADR-0035 keeps computed sorts offset. |
| Loaner fleet (`LoanerVehiclesController.list`, `loaner.vehicle.read`, site) | skipped | A fleet is a handful of vehicles per site, well under the 2,000 cap, and the table has no pager (`pageCount={1}`). |
| Loaner bookings (`LoanerBookingsController.list`, `loaner.booking.read`, site) | skipped | The page and Cmd+K read the whole list and filter by vehicle in the browser (the timeline of the selected vehicle, the badge, the global search), so a block-wise list would break those consumers. A server-side `loanerVehicleId` filter comes first; separate ticket. |

## Customers & customer vehicles (AUT-957)

| Endpoint | Sort field | ASC cursor | DESC cursor | Default / cap | Capped count |
| --- | --- | --- | --- | --- | --- |
| `GET /api/customers?pagination=cursor` | `createdAt` (default, newest first; `id` tiebreaker in the same direction) | yes | yes | 50 / 100 | `GET /api/customers/capped-count` |
| `GET /api/vehicles?pagination=cursor` | `createdAt` (default, newest first; `id` tiebreaker in the same direction) | yes | yes | 50 / 100 | `GET /api/vehicles/capped-count` |

Offset contracts stay the default and are unchanged (`company_name`, `email`, `address_city` on customers; `make`, `model`, `year`, `plate`, `vin`, and relation `customer` on customer vehicles stay offset). In cursor mode `page` / `pageSize` return 400 `LIST_CURSOR_PARAM_FORBIDDEN`. Both lists are tenant-wide (`scope: 'tenant'`) behind Scope Context (ADR-0038) in one REPEATABLE READ snapshot (428 `CONTEXT_REQUIRED`, 412 `CONTEXT_MISMATCH`). Permissions: `customer.read` (customers) and `vehicle.read` (customer vehicles); `TECH` gets 403 on list and count. `createdAt` is `timestamp(3)`; the cursor carries UTC ISO with milliseconds. Indexes: migration `20261126120000_aut957_customers_vehicles_cursor_indexes`. Plans: [aut957-customers-vehicles-explain-evidence.md](./aut957-customers-vehicles-explain-evidence.md).

**Vehicle stock cursor constraints (AUT-958):** `stock_status` is a direct nullable enum column on `vehicles` and is supported as a cursor sort (migration `20261125120000_aut958_vehicle_stock_status_cursor_index`, plans: [aut958-vehicle-stock-status-explain-evidence.md](./aut958-vehicle-stock-status-explain-evidence.md)) when a draft-free `stock_status` filter is active. Merged `ON_ORDER` / "All statuses" (unset `stock_status`) rows stay **offset-only**: they concatenate two separate tables (`vehicle_purchases` `status=DRAFT, acquisition_kind=DIRECT` before `vehicles`), where `vehicle_purchases` has no `stock_status` column and no keyset indexes, so a single-table keyset cursor with a stable unique `id` tiebreaker cannot be formed without denormalization or weakening the draft-merge rule. Cursor and capped count therefore require a `stock_status` filter that excludes draft merge (any value except unset / `ON_ORDER`).

**Parts offset-only sorts (AUT-958):** `status` (stock level) is a computed ATP aggregate over `inventory_stocks` + `superseded_by`, and `warehouse_location` (location) is a 1-to-many `inventory_stocks -> storage_locations` relation. Neither is a column on `catalog_items` and neither is sortable in offset mode (`enableSorting: false`), so both stay offset-only without denormalization.

## Consumers (API)

| Endpoint | Primary consumers | Notes |
| --- | --- | --- |
| `GET /api/vehicle-stock` | `apps/core-web` `vehicleStockKeys` / Vehicle stock list | Infinite list (AUT-890, AUT-958) when a draft-free status is selected with any cursor sort (including `stock_status`); "all statuses" and `ON_ORDER` stay offset |
| `GET /api/inventory` | `apps/core-web` inventory hooks / Item list | Infinite list (AUT-890) on `sku`, `name`, `price` or no sort; any other sort (`status`, `warehouse_location`) stays offset |
| `GET /api/sales/invoices` | `apps/core-web` `invoiceKeys` / Invoice list | Infinite list (AUT-891) on `invoice_number`, `date` or no sort; customer, status and total sort stay unpaged |
| `GET /api/workshop/estimates` | `apps/core-web` `workshopEstimateKeys` / Estimates (KVA) list | Infinite list (AUT-959) on `sent_at` or no sort; other sorts stay on legacy Load more |
| `GET /api/credit-notes` | `apps/core-web` `creditNoteKeys` / Credit note list | Infinite list (AUT-960) on `date` or no sort; any other sort stays offset |
| `GET /api/purchase-invoices` | `apps/core-web` `purchaseInvoiceKeys` / Incoming bill list | Infinite list (AUT-960) on `due_date`, `invoice_date`, `vendor_invoice_number` or no sort; vendor, status and total sort stay offset |
| `GET /api/purchase-orders` | `apps/core-web` `purchaseOrderKeys` / Purchase order list | Infinite list (AUT-961) on `createdAt`, `order_number` or no sort; vendor and status sorts stay offset |
| `GET /api/vendors` | `apps/core-web` `vendorKeys` / Supplier list | Infinite list (AUT-961) on `name` or no sort; email and account number sorts stay offset |
| `GET /api/tyre-sets` | `apps/core-web` `tyreStorageKeys` / Tyre storage list | Infinite list (AUT-962) on the default order (no sort); any column sort stays offset |
| `GET /api/vehicle-stock/gewaehrleistung-due` | `apps/core-web` `vehicleGewaehrleistungKeys` / Warranty due list | Infinite list (AUT-963) on the default order (no search, no sort); search and column sorts keep the unpaged list in the browser |
| `GET /api/workshop/orders` | `apps/core-web` `workshopKeys` / Workshop order list | Infinite list (AUT-956) on `createdAt` or no sort; `order_number`, `status`, `customer`, `vehicle` sorts stay offset |
| `GET /api/customers` | `apps/core-web` `customerKeys` / Customer list | Infinite list (AUT-957) on `createdAt` or no sort; `company_name`, `email`, `address_city` sorts stay offset |
| `GET /api/vehicles` | `apps/core-web` `vehicleKeys` / Customer vehicle list | Infinite list (AUT-957) on `createdAt` or no sort; `vehicle`, `year`, `vin`, `plate`, `customer` sorts stay offset |
| MCP `list_catalog_items` | Agent MCP read tools | Separate keyset; not replaced in LF 10a |

## Search / filter fields (server-side)

| Endpoint | Search | Filters |
| --- | --- | --- |
| Vehicle stock | `vin`, `plate`, `make`, `model`, `color` (contains, case-insensitive OR) | `stock_status` |
| Inventory | `name`, `sku`, brand name (contains OR) | `location`, `brand`, `brandId` |
| Workshop orders | order number, id, customer first / last / company name, vehicle make / model / plate / VIN (contains OR) | `customerId` (live statuses only) |
| Customers | `first_name`, `last_name`, `company_name`, `email` (contains OR), legacy external ID | `type` (`PRIVATE`, `COMPANY`) |
| Customer vehicles | `make`, `model`, `plate`, `vin`, `engine_code`, customer first / last / company name (contains OR), legacy external ID | — |

Cursor payload binds a hash of normalized filter context plus tenant and active site id (session-scoped, ADR-0013 / ADR-0022).

## Exports

| Endpoint | Export scope | Cursor pilot impact |
| --- | --- | --- |
| Vehicle stock | Listing export per vehicle (`/listing/export/*`) | none |
| Inventory | No list-wide server export in pilot | none |

## Realtime invalidations

| Entity / domain | Frontend cache keys | Infinite-list note (LF 10b+) |
| --- | --- | --- |
| `Vehicle` (dealer stock) | `vehicleStockKeys` | Mark stale; no retained-page refetch (ADR-0035 §7) |
| `Vehicle` (customer vehicles) | `vehicleKeys` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-957) |
| `Customer` | `customerKeys` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-957) |
| `CatalogItem` / stock | `inventoryKeys` (TanStack) | Same explicit refresh contract |
| `Invoice` (new `INVOICE` event, AUT-891) | `invoiceKeys.all` | Cursor lists are marked stale without refetch; "Liste aktualisieren" |
| `WorkshopOrder` | `workshopKeys` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-956) |
| `CreditNote` | `creditNoteKeys.all` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-960) |
| `PurchaseInvoice` | `purchaseInvoiceKeys.all` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-960) |
| `PurchaseOrder` | `purchaseOrderKeys.all` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-961) |
| `Vendor` | `vendorKeys.all` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-961) |
| `VehicleSale` | `vehicleGewaehrleistungKeys.all` | Cursor list is marked stale without refetch; "Liste aktualisieren" (AUT-963) |

## Index migrations (additive)

See migration `20261105120000_aut888_list_cursor_keyset_indexes`: `(tenant_id, [site_id], sort_col, id)` for each whitelisted pilot sort on `catalog_items` and site-scoped `vehicles`.

## Query plan evidence

LF 10a adds indexes aligned with keyset `ORDER BY`. CI e2e Postgres does not bulk-load catalog-scale rows, so **synthetic EXPLAIN evidence** is captured separately:

- **Doc:** [aut888-list-cursor-explain-evidence.md](./aut888-list-cursor-explain-evidence.md) — disposable local PG 16, **15 000** synthetic `catalog_items` + **5 000** synthetic dealer-stock `vehicles`, raw `EXPLAIN (ANALYZE, BUFFERS)` for pilot sorts and capped-count probes.
- **Reproduce:** `tools/aut888-list-cursor-explain/run-local-explain.sh` (synthetic data only; no QA/prod).

At that fixture size, **first-page** keyset sorts often start from the matching composite index on `(tenant_id, sort_col, id)` (inventory) or `(tenant_id, site_id, sort_col, id)` on `vehicles` when the planner can apply predicates as index conditions. **Mid-list continuation** may still walk the index from the start and apply sort/keyset predicates as **Filter** (cost grows with page depth — see evidence doc). Vehicle list filters set **`vehicles.site_id`** and **`location.site_id`** (equivalent for parked stock under the composite FK). Capped-count id probes may still **seq scan** with filters (documented in the evidence summary).

Under the product list cap (~2 000 visible rows), deep continuation is bounded in practice, but it is **not** a constant-time seek per page; LF 10b UI should still prefer refresh over retaining many stale pages (ADR-0035 §7).

## Pilot UI mode (AUT-890)

The frontend chooses one mode per list state and never mixes cursor and offset inside one query. `isInventoryCursorSort` and `isVehicleStockCursorMode` (`apps/core-web/src/api/`) are the single source of the switch.

| List | Infinite (cursor, blocks of 50, 2 000-row cap) | Offset (pages) |
| --- | --- | --- |
| Parts | no sort, `sku`, `name`, `price` | any other `sortField` (`status`, `warehouse_location`, hand-edited link, saved view) |
| Vehicle stock | status filter In stock / Reserved / In prep / Sold, with no sort or `make`, `model`, `year`, `vin`, `plate`, `color`, `stock_status`, `updatedAt` | "All statuses" (merges draft purchases), status On order |

Search-filtered plans: [aut890-search-filter-explain-evidence.md](./aut890-search-filter-explain-evidence.md).
