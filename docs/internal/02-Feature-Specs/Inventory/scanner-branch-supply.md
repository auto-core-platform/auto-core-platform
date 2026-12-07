---
title: "Scanner Branch Supply, Accepting Overages, and Transfer Slip Printing (AS-6a)"
date: "2026-12-06"
module: "Inventory"
status: approved
linear-project: "Lager-Scanner: autoscan-Integration"
linear-milestone: "Phase 6"
tags:
  - feature-spec
  - inventory
  - stock-transfer
  - purchase
  - integration
  - autoscan
---

# Scanner Branch Supply, Accepting Overages, and Transfer Slip Printing (AS-6a)

## Summary

Phase 6 (`P6`) of [ADR-0044](../../01-ADR/2026-12-05-autoscan-scanner-integration.md) completes end-to-end branch supply on the autoscan warehouse scanner and lifts the strict PO-receipt blocks for over-deliveries and unordered catalog articles. An approved same-GmbH `StockTransfer` (`T:<transfer_number>`) can be picked at the source branch via autoscan's `BranchOrder` customer order type onto the source site's `KOM` pick location and auto-shipped on full `FinishCustomerOrder`; once `SHIPPED`, the target branch receives it through `ArticleAccepting` (and optionally puts it away from `WE` via `ArticleStoring`). Purchase order containers switch `EnableAddingOfNewArticles = true` so over-deliveries and positively costed unordered catalog articles can be booked in one scan flow, while SOAP `Create*PrintJob` stays out of scope in favour of autoscan `ClientOnly` label printing and a browser-printable web slip with a Code 128 `T:` barcode.

### Non-Goals and Anti-Criteria

- **Cross-GmbH moves stay refused.** `Site.legal_entity_id` must match between `from_site` and `to_site` across `TransferArticle`, `BranchOrder` picking/shipping, shipped-transfer accepting/storing, and web transfer operations. Any cross-GmbH attempt is refused with a type-2 scanner business error (or HTTP `422` in the web API).
- **Direct cross-site `TransferArticle` stays refused (`A20103`).** `TransferArticle` with `ToStorageLocation` pointing to another same-GmbH site continues to return `A20103` ("Standortwechsel nur über Umlagerungsauftrag"). Branch stock movement must go through an approved `StockTransfer` (`BranchOrder` → `SHIPPED` → `ArticleAccepting`).
- **No short-shipping on `StockTransfer`.** Per [ADR-0022](../../01-ADR/2026-08-31-site-operational-scope.md) §6, shipping remains one-shot and full (`shipped_qty = approved_qty`). Partial picks stay `APPROVED` on `KOM` until completed or completed via web ship top-up.
- **No SOAP server-side print queue (`Create*PrintJob`).** All `Create*PrintJob` SOAP operations remain out of scope (type-1 error `A10901`). Cloud Run has no direct access to local branch printers; label printing uses autoscan's native `PrintingTarget = "ClientOnly"` setting, and paper documents use web browser printing (`window.print()`).
- **No invented prices on unordered articles.** Unordered PO receipts without a positive `VendorArticle.last_cost` or `CatalogItem.cost_price` are refused (`A20307`) rather than creating unvalued stock or diluting moving average with `0.00`.
- **Terminology constraint.** Specifications, docs, and tickets refer only to `"pilot customer"` — never a real dealership or customer name.

---

## User Stories

- As a **source-branch parts clerk**, I want to pick an approved stock transfer (`BranchOrder`, `T:<transfer_number>`) onto `KOM` using the scanner — including partial picks across shifts — and ship it automatically when the last line is finished so the target branch sees accurate in-transit stock.
- As a **target-branch parts clerk**, I want to receive a shipped stock transfer (`T:<transfer_number>`) in `ArticleAccepting` (and optionally put it away from `WE` in `ArticleStoring`) without seeing the source branch's bin codes so incoming branch deliveries follow my normal receiving flow.
- As a **receiving clerk**, I want to scan over-deliveries and extra catalog articles delivered in a vendor shipment directly on the purchase order container so a vendor surplus or substitution does not stall goods receipt at the dock.
- As a **parts clerk**, I want a scannable `T:<transfer_number>` Code 128 barcode and printable transfer slip on the web transfer detail page so paper accompanying the tote can be scanned at both branches.

---

## Detailed Design

### 1. `BranchOrder` Picking and Shipping at the Source Branch (`from_site`)

1. **Contract type and eligibility.**
   - `GetCustomerOrderSummaries` accepts `Type = "BranchOrder"` alongside `"ServiceOrder"` and `"PartSalesOrder"`. `DescriptiveType` is localized via `locales/*/integrations.json` (`scanner.orders.branchOrder`: `"Umlagerung"` / `"Branch transfer"`).
   - Eligible documents: `StockTransfer` where `from_site_id = target.siteId`, `from_site.legal_entity_id = to_site.legal_entity_id`, `status = APPROVED`, and at least one line has `approved_qty > 0` (ordered newest first, `take = 200`). Zero-approved lines (`approved_qty = 0`) are excluded from contract line items.
   - `CustomerName` on `CustomerOrder` and `CustomerOrderSummary` carries `to_site.name` (fallback `to_site.code`). `OrderDate` is `transfer.createdAt.toISOString()`.
   - Warehouse scope (`target.warehouseLocationId`): consistent with `ServiceOrder` and `PartSalesOrder`, transfers are site-level documents and stay visible regardless of warehouse root, while `StoragesToPickFrom` and `ActualStorages` list bins inside the request's warehouse scope (or the frozen `line.source_location_id` if already set on the line).

2. **Self-discriminating order number (`T:` prefix).**
   - `BRANCH_ORDER_PREFIX = "T:"` (`branchContractNumber(transferNumber)` → `T:<transfer_number>`).
   - `DescriptiveNumber` holds the plain `transfer_number` (e.g. `TR-2026-0001`).
   - `parseOrderNumber` distinguishes `W:`, `S:`, `T:`, and `plain`. When a plain number is entered in `GetCustomerOrder` or `InitCustomerOrder`, `ScannerOrderReadService` looks up all three eligible tables at `target.siteId` (`workshop_orders`, `sales_orders`, `stock_transfers` where `from_site_id = target.siteId`). Collision across **any two or more** tables is refused with `A10702` (message/text updated to mention scanning the document barcode across workshop, sales, and branch transfer documents).

3. **Permissions and `SCANNER_OPERATION_TABLE`.**
   - `GetCustomerOrderSummaries`, `GetCustomerOrder`: `stock.transfer.read` when `Type === 'BranchOrder'` or resolved kind is `'branch'` (`selectedByInput: true` alongside `workshop.order.read` and `sales.order.read`).
   - `InitCustomerOrder`, `UpdateCustomerOrderLineItem`, `DeliverAllCustomerOrderLineItems`, `FinishCustomerOrder`, `AddCustomerOrderArticleLineItem`: `stock.transfer.ship` when resolved kind is `'branch'` (`selectedByInput: true` alongside `workshop.parts.pick` and `sales.order.update`).
   - Both permissions belong to `BACK_OFFICE` (`OWNER`, `ADMIN`, `SALES`) and require active `SiteMembership` on `from_site_id` (`runWithExplicitSite` enforces this). Cross-GmbH transfers (`from_site.legal_entity_id !== to_site.legal_entity_id`) are refused with type-2 error (`ConflictError` → `A20701`).

4. **Reserving picked stock on `KOM` (`StockTransferLinePick`).**
   - Picking never moves stock into `in_transit` immediately; instead, it mirrors `PartSalesOrder` (`AS-5c` / `AS-5e`) using `from_site`'s system pick location `KOM` (`type = bin`, `is_system = true`, created idempotently if missing, same helper as `SalesPickService.ensurePickLocation`).
   - New model **`StockTransferLinePick`**: `tenant_id`, `site_id` (`from_site_id`), `stock_transfer_line_id`, `catalog_item_id`, `source_location_id`, `pick_location_id` (`KOM`), `quantity`, `released_quantity`, `consumed_quantity`, `user_id`, timestamps.
   - `ActualQuantity` on `CustomerOrderArticleLineItem` is `sum(quantity - released_quantity - consumed_quantity)` (the open picked quantity waiting on `KOM`). `TargetQuantity` is `line.approved_qty`. `ActualStorageCodes` is `[KOM]` when `ActualQuantity > 0`, else `[]`.
   - **`UpdateCustomerOrderLineItem`** receives absolute `ActualQuantity`:
     - `TargetQuantity !== line.approved_qty` → `A20704` (`TARGET_CHANGED`).
     - `ActualQuantity > line.approved_qty` → `A20703` (`OVER_ISSUE`).
     - If `ActualQuantity > currentOpenPick`: allocates `ActualQuantity - currentOpenPick` under the transfer-line lock and stock-row locks (sorted stock ids), moves stock via `StockMoveService.moveWithinSite` (`source -> KOM`), calls `AtpService.reserveOnHand` on `KOM`, writes `StockTransferLinePick`, and calls `AtpService.reconcileStock`.
       - **Source bin choice:** If `line.source_location_id` is already set on the `StockTransferLine` (suggested at create or locked during `approve`), picking **must** take only from `line.source_location_id` (if insufficient unreserved stock there → `A20710` `SALES_SHORT` / `INSUFFICIENT_FREE_STOCK`, matching `resolveShipSource` in `stock-transfer-mutation.service.ts`!). If `line.source_location_id` is null, picking allocates in ADR-0044 §10 order: article default bin → remaining warehouse/site bins by available quantity descending, then `code` ascending.
     - If `ActualQuantity < currentOpenPick`: releases `currentOpenPick - ActualQuantity` LIFO across open `StockTransferLinePick` rows (`AtpService.releaseOnHand` on `KOM`, `StockMoveService.moveWithinSite` `KOM -> pick.source_location_id`, increment `released_quantity`, `AtpService.reconcileStock`).
     - Short free stock (`available < delta`) throws `A20710`; **`DeliverAllCustomerOrderLineItems`** picks every line with `openPick < approved_qty` to `approved_qty` atomically (any shortage rolls back all lines and returns `A20708`).
   - **`AddCustomerOrderArticleLineItem`** on a `BranchOrder` is refused with `A20711` (`ADD_BRANCH_ARTICLE`, type 2: "Artikel in einer Umlagerung können nur im Web hinzugefügt werden" / "Parts can only be added to a transfer in the web app").
   - **`AtpService.reconcileStock`** extends its expected reservation sum to:
     `open ON_HAND PartsReservations + open SalesOrderItemPicks + open StockTransferLinePicks`.
   - **`GetArticles.CustomerOrderReservations`** includes open `StockTransferLinePick` rows (`kind = 'T'`, `CustomerOrderNumber = T:<transfer_number>`, `CustomerName = to_site.name`).

5. **Partial picking, ship step, and web integration.**
   - `InitCustomerOrder` leaves `StockTransfer.status` as `APPROVED` (no new enum state is needed; `CustomerOrder` notices/summaries signal partial progress).
   - **`FinishCustomerOrder` on a `BranchOrder`:**
     - Takes transfer site locks and transfer line locks; checks `Site.is_active` for both `from_site` and `to_site` and `from_site.legal_entity_id === to_site.legal_entity_id`.
     - **Case A — All `approved_qty > 0` lines are fully picked (`openPick == approved_qty`):**
       - Atomically auto-ships (`APPROVED -> SHIPPED`, `version + 1`, `shipped_by_user_id = tenantUserId`):
         - Releases reservation on `KOM` (`AtpService.releaseOnHand`) and marks each open `StockTransferLinePick` consumed (`consumed_quantity += open`, so `open == 0`).
         - Writes `TRANSFER_OUT` (`KOM`) + `TRANSFER_IN` (`from_site` `in_transit`) ledger pair per line (`movementGroupId = randomUUID()`, cost basis from `CatalogItem.cost_price`, matching `StockTransferLedgerPostingService.writeShipLedgerPairs`).
         - Updates each shipped `StockTransferLine`: `shipped_qty = approved_qty` and `source_location_id = KOM` (for lines with `approved_qty > 0`, since physical shipment left `KOM` — and `KOM` is an active `bin` on `from_site`, so `returnTransfer` remains valid back into `KOM`; zero-approved lines keep `source_location_id = null`).
         - Emits `emitStockTransferUpdated` (after transaction commit) so web clients at both sites refresh immediately.
     - **Case B — One or more `approved_qty > 0` lines are still short (`openPick < approved_qty`):**
       - Leaves `StockTransfer.status = APPROVED` and keeps all open `StockTransferLinePick` rows reserved on `KOM`.
       - Does **not** create a partial shipment. Subsequent `GetCustomerOrder` / `InitCustomerOrder` calls include `DocumentNotice(Priority = 'Warning')` per short line (`shortTitle` / `shortDetails`) and `GetCustomerOrderSummaries` includes `NoticeSummary(Priority = 'Warning', shortSummary)` whenever any `openPick > 0` and any line is short.
   - **Web `StockTransferMutationService.ship` (`POST /api/stock-transfers/:id/ship`) with existing `KOM` picks:**
     - If lines have zero open `StockTransferLinePick`s, existing behavior is unchanged (`sourceLocationId -> in_transit`).
     - If a line has open `StockTransferLinePick`s (`open > 0`) and `open == approved_qty`, `ship` consumes the `KOM` picks directly (`KOM -> in_transit`) without requiring the user to supply a source bin again.
     - If a line is partially picked (`0 < open < approved_qty`), `ship` first moves `approved_qty - open` from the web-supplied `sourceLocationId` onto `KOM` (honouring `line.source_location_id` if already set on the line), then ships the full `approved_qty` from `KOM -> in_transit`.
   - **Web `cancel` (`APPROVED -> CANCELLED`) and new `release-picks`:**
     - `StockTransferMutationService.cancel` releases any open `StockTransferLinePick` rows back to their `source_location_id` inside the cancellation transaction before transitioning to `CANCELLED`.
     - New endpoint **`POST /api/stock-transfers/:id/release-picks`** (`"Kommissionierung zurücksetzen"`, permission `stock.transfer.ship`, `from_site` membership, optional `{ lineId?, expectedVersion }`): releases open `StockTransferLinePick` rows (for one line or all lines) on an `APPROVED` transfer back to their `source_location_id`, increments `version`, and emits realtime update.
   - **No deletion:** `StockTransferLinePick` rows are audit/pick history; never hard-deleted via ordinary APIs.

---

### 2. Shipped-Transfer Receiving and Optional Put-Away at the Target Branch (`to_site`)

1. **Dual-source `ArticleAccepting` containers.**
   - `GetArticleAcceptingContainers` and `GetArticleAcceptingContainerSummaries` serve both `PurchaseOrder` and shipped `StockTransfer` at `target.siteId`, filtered by the linked user's permissions:
     - If the user holds `purchase.order.read`, include eligible `PurchaseOrder`s (`site_id = target.siteId`).
     - If the user holds `stock.transfer.read`, include eligible `StockTransfer`s (`to_site_id = target.siteId`, `from_site.legal_entity_id = to_site.legal_entity_id`).
     - If the user holds **neither** permission, return `A30904` (`SCANNER_PERMISSION_DENIED`) from `SCANNER_OPERATION_TABLE`. (An anonymous read when `anonymous_reads = true` sees both).
   - **Which transfers appear:**
     - Containers & `New`/`Edited` summaries: `status = SHIPPED`, `to_site_id = target.siteId`, same `legal_entity_id`, and at least one line with `shipped_qty > 0`.
     - `GetArticleAcceptingContainerSummaries`:
       - `New`: `SHIPPED` where every line has `received_qty == 0 && returned_qty == 0`.
       - `Edited`: `SHIPPED` where at least one line has `received_qty + returned_qty > 0`.
       - `Finished`: `COMPLETED` where `updatedAt >= now - 7 days`.
   - **Contract fields for a transfer container:**
     - `Id`: `transfer.id`.
     - `Number`: `T:<transfer_number>` (`DescriptiveNumber = transfer.transfer_number`).
     - `Vendor`: `{ Number: from_site.code, Name: from_site.name }` (`from_site` branch identity is allowed by ADR-0022; **source-bin ids/codes from `from_site` are NEVER included anywhere in container, line, or storing payloads**).
     - `DeliveryDate`: `transfer.updatedAt.toISOString()` (ship timestamp), `PostingDate`: `""`, `DocumentDate`: `transfer.createdAt.toISOString()`, `VendorShipmentNumber`: `""`.
     - `EnableAddingOfNewArticles`: **`false`**.
     - `RequiresFinish`: **`false`** (status settles automatically via `StockTransferCommandService.settleTransfer`).
     - **Lines:** Only lines with `shipped_qty > 0`:
       - `Id`: `line.id`.
       - `TargetQuantity`: `line.shipped_qty.sub(line.returned_qty)` (the net receivable quantity; if `returned_qty > 0` in web, `TargetQuantity` reflects what remains deliverable to `to_site` and a `DocumentNotice(Priority = 'Info')` informs the receiver).
       - `ActualQuantity`: `line.received_qty`.
       - `HasTargetQuantity`: `true`.
       - `AdditionalInfo`: duplicate hint text if flagged (`ScannerWrite`), else `""`.
       - `Notices` on `Init`/`Get`: duplicate `Warning` notices when flagged; `Info` notice if `returned_qty > 0` on any line.

2. **Self-discriminating container lookup (`T:` prefix).**
   - `GetArticleAcceptingContainers(Filter)` matches `transfer_number` (substring, insensitive; if `Filter` starts with `T:`, strip `T:` to match `transfer_number`) and `order_number` on POs.
   - `InitArticleAcceptingContainer`, `UpdateAcceptedArticleQuantity`, `UpdateAcceptedArticleQuantityForLineItem`, and `FinishArticleAcceptingContainer`:
     - When `Id` is supplied, resolve across `PurchaseOrder` (`site_id = target.siteId`) and `StockTransfer` (`to_site_id = target.siteId`); enforce the corresponding write permission (`purchase.order.receive` vs `stock.transfer.receive`, matching `SCANNER_OPERATION_TABLE`'s `access: 'write'` classification).
     - When only `Number` is supplied: `T:<num>` looks up `StockTransfer` only; a plain number looks up both `PurchaseOrder` (`site_id = target.siteId`) and `StockTransfer` (`to_site_id = target.siteId`) and refuses with **`A10303`** (`AMBIGUOUS_CONTAINER_NUMBER`) if both match.
     - Cross-GmbH transfer (`from_site.legal_entity_id !== to_site.legal_entity_id`) is refused with type-2 business error (`ConflictError` → `A20301`).

3. **Write rules (`UpdateAcceptedArticleQuantity` & `UpdateAcceptedArticleQuantityForLineItem`).**
   - **Positive scans only:** `QuantityDifference < 0` on a transfer container is refused with **`A20306`** (`TRANSFER_REVERSAL_IN_WEB`: "Korrekturen und Rücksendungen einer Umlagerung erfolgen im Web" / "Stock transfer corrections and returns must be done in the web app"). Physical returns and bin moves use web `returnTransfer` (`POST /api/stock-transfers/:id/return`) or `TransferArticle` / web `"Umlagern"`.
   - **Exact article match (no supersession):** `UpdateAcceptedArticleQuantity` matches `CatalogItem` by `sku`, `ean`, or `oem_numbers` **without** resolving `superseded_by_id`, because the `from_site` `in_transit` ledger holds the exact `line.catalog_item_id`. Unmatched article or article not on the transfer → **`A20304`** (`NOT_ON_ORDER`).
   - **No over-receipt:** Under the line lock and site locks (`StockTransferSiteLockService.lockSitesForTransfer`), check `line.received_qty + difference <= line.shipped_qty - line.returned_qty`. Exceeding it → **`A20302`** (`OVER_RECEIPT`).
   - **Destination bin resolution (ADR-0022 §6 freeze):**
     1. If `line.dest_location_id` is already set (e.g. from an earlier partial receive in web or scanner), **must** book into `line.dest_location_id` (even if a receiving bin is configured or default bin changed later; validate `dest_location_id` is still an active `bin` on `to_site`).
     2. Else if `target.receivingBinId` is configured on the installation's storage mapping → use `target.receivingBinId` (`WE`) and create/top-up a `PutawayLine` referencing `stock_transfer_line_id`.
     3. Else lookup `CatalogItemDefaultLocation` for `(tenantId, to_site_id, line.catalog_item_id)` in `target.warehouseLocationId` (then site-wide default).
     4. Else resolve the General Bin of `(to_site_id, target.warehouseLocationId)`.
     - First receive persists `line.dest_location_id = destLocationId`.
   - **Ledger posting and settlement:**
     - Increments `line.received_qty` with optimistic guard (`received_qty`, `returned_qty`) and increments `transfer.version` + sets `received_by_user_id = actor.userId`.
     - Posts `TRANSFER_OUT` (`from_site` `in_transit`) + `TRANSFER_IN` (`to_site` `destLocationId`) via `StockTransferLedgerPostingService.writeSettlementLedgerPairs` (passing `authorizedSiteIds: [transfer.from_site_id, transfer.to_site_id]`, copying `cost_basis` from `from_site`'s `TRANSFER_OUT` ship movement, zero valuation effect).
     - Calls `StockTransferCommandService.settleTransfer`, which moves `SHIPPED -> COMPLETED` when every line has `received_qty + returned_qty == shipped_qty`.
     - Records a `ScannerWrite` row with `stock_transfer_line_id: line.id`, `target_location_id: destLocationId`, `movement_group_id` (advisory lock keyed on `stock_transfer_line_id`, preserving 20s–10min duplicate-hint detection on `AdditionalInfo` and container `Notices`).
     - Emits `emitStockTransferUpdated` after commit.

4. **`ArticleStoring` support for transfer lines in `WE`.**
   - `PutawayLine` gains nullable `stock_transfer_line_id` (mutually exclusive with `purchase_order_item_id`).
   - `GetArticleStoringContainers` returns both PO containers and transfer containers (`Id = transfer.id`, `Number = T:<transfer_number>`, `DescriptiveNumber = transfer.transfer_number`, `VendorName = from_site.name`) filtered by the linked user's `purchase.order.read` / `stock.transfer.read` permission (refusing `A30904` if neither).
   - `PutArticleIntoStorageForLineItem` and `PutArticlesIntoStorages` stay guarded by `stock.move` and work identically for transfer `PutawayLine`s (moving `WE -> bin` on `to_site` via `moveWithinSite`). `containerId` filtering matches `purchase_order_id` OR `stock_transfer_line.transfer_id`.

---

### 3. Over-Deliveries and Unordered Catalog Articles in Purchase Order Accepting

Applies **only to `PurchaseOrder` containers** (`EnableAddingOfNewArticles = true`). Transfer containers remain strict (`EnableAddingOfNewArticles = false`).

1. **Receivable PO statuses on the scanner.**
   - `ScannerAcceptingReadService` exposes POs in `SENT`, `PARTIAL`, **and `COMPLETED`** (within a 7-day window in `Finished` summaries, or directly by `Init`/`Get`/`Update*` at any time while `Site.is_active` and `PurchaseOrder.site_id === target.siteId`).
   - Rationale: if a clerk scans the last ordered unit of a PO (moving it `PARTIAL -> COMPLETED`), and the same carton contains an over-delivery or an extra unordered item, the scanner must not reject the next scan in that carton with `409/A20301`.

2. **Over-delivery on an existing PO line (`UpdateAcceptedArticleQuantityForLineItem` or `UpdateAcceptedArticleQuantity` matching an ordered line).**
   - `TargetQuantity = line.quantity`, `HasTargetQuantity = true`.
   - When `line.quantity_received + difference > line.quantity`:
     - Allowed on the scanner (while keeping `PurchaseReceiptService.receiveItems` strict for existing web callers unless opted in via a dedicated flag/method so web API behavior and existing tests stay intact).
     - `PurchaseOrderItem.quantity_received` increments by `difference` (valuation uses `poItem.unit_cost`).
     - **Allocated `PartsReservation` split:** If the PO line has an active allocated `PartsReservation`, compute:
       - `openToStage = max(0, reservation.quantity - reservation.quantity_received)`
       - `stageQty = min(difference, openToStage)`
       - `freeExcessQty = difference - stageQty`
       - Only `stageQty` stages into the workshop `staging_tote` (`PartsReservation.quantity_received`, `quantity_staged`, `status`, and a `PURCHASE_RECEIPT` ledger row into the tote + `ScannerReceipt` row pointing to `toteId`).
       - Any `freeExcessQty > 0` books as a **separate** free-stock `PURCHASE_RECEIPT` ledger row (`partsReservationId = null`) into the line's free-stock destination (`WE` with `PutawayLine`, else default bin, else General Bin), with its **own** `ScannerReceipt` row pointing to `freeLocationId`.
       - This keeps workshop `PartsReservation` quantities strictly invariant while ensuring excess units are sellable free stock and cleanly reversible by `ScannerReceiptReversalService` (which already checks per-receipt bin free stock vs reservation staging!).
     - **Notices:** Any PO line where `quantity_received > quantity > 0` adds an over-delivery `DocumentNotice(Priority = 'Warning')` on the container (`Get`/`Init`) and `NoticeSummary` (`Priority = 'Warning'`, unless a duplicate warning already takes precedence).

3. **Unordered catalog article on a PO (`UpdateAcceptedArticleQuantity` without an existing matching line).**
   - When `EnableAddingOfNewArticles = true`, autoscan sends `UpdateAcceptedArticleQuantity` with `ArticleNumber` and `QuantityDifference` (using the operation documented for newly added rows).
   - **Negative scan before any line exists (`QuantityDifference < 0`):** Refused with `A20304` (`NOT_ON_ORDER`). (Once an unordered line with `quantity = 0` exists and has `quantity_received > 0`, subsequent negative scans hit that line and reverse via `ScannerReceiptReversalService` as usual.)
   - **Catalog match:** Look up `CatalogItem` in the tenant via the same ordered match (`sku`, then `ean`, then `oem_numbers`, following `superseded_by_id` to its successor). If not found in `CatalogItem`, throw `NotFoundError` (`A40301` — we **never** invent new `CatalogItem` rows on the scanner).
   - **Strict positive cost resolution (moving-average valuation integrity):**
     1. Look up the most recent `VendorArticle` (`where: { tenant_id, vendor_id: order.vendor_id, catalog_item_id: item.id }`, `orderBy: { updatedAt: 'desc' }`) with `last_cost > 0`.
     2. Else use `item.cost_price` if `item.cost_price > 0`.
     3. If **neither** yields a cost `> 0`, refuse with **`A20307`** (`UNORDERED_NO_COST`: "Kein Einkaufspreis hinterlegt. Position zuerst im Web anlegen." / "No purchase cost configured. Add the line in the web app first."). Never book at `0.00` or `null` cost.
     - Note: Vendor brand restrictions (`Vendor.supportedBrands`) do not block physical receipt of an existing tenant `CatalogItem` that already arrived in the carton.
   - **PO line creation / reuse and receipt:**
     - Under the PO header lock, check if the PO already has an unordered line (`catalog_item_id = item.id && quantity == 0`). If so, reuse that `PurchaseOrderItem`; otherwise create a new `PurchaseOrderItem` (`quantity = 0`, `quantity_received = 0`, `unit_cost = resolvedCost`).
     - Receive `difference` into free stock (`WE` + `PutawayLine`, else default bin, else General Bin), create `ScannerReceipt` and `ScannerWrite`.
     - **Contract serialization for unordered lines (`quantity == 0`):**
       - `TargetQuantity = "0.000"`, `HasTargetQuantity = false`, `ActualQuantity = quantity_received`.
       - Adds an unordered-item `DocumentNotice(Priority = 'Warning')` (`scanner.accepting.unorderedTitle` / `unorderedDetails`) and `NoticeSummary`.
       - If an unordered line (`quantity == 0`) is later completely reversed back to `quantity_received == 0`, omit it from `AcceptingView.lines` (so the scanner no longer displays a phantom zero-ordered, zero-received row; the DB row stays for audit/FK integrity with `ScannerReceipt`/`ScannerReceiptReversal`).

4. **PO status calculation (`determinePostReceiptStatus` & `recomputePurchaseOrderStatus`).**
   - Update both `determinePostReceiptStatus` (`apps/core-api/src/purchase/purchase-receipt.helpers.ts`) and `recomputePurchaseOrderStatus` (`apps/core-api/src/purchase/purchase-order-guards.helpers.ts`):
     - Partition items into `ordered = items.filter(i => i.quantity > 0)` and `unordered = items.filter(i => i.quantity == 0)`.
     - If `ordered.length > 0`:
       - `COMPLETED` iff every `i` in `ordered` has `i.quantity_received >= i.quantity`.
       - `PARTIAL` iff not all `ordered` are complete, and `any(items, i => i.quantity_received > 0)` (an unordered item received before all ordered lines are done keeps the PO `PARTIAL`, never premature `COMPLETED`!).
       - `SENT` (if `currentStatus` was `SENT` / `PARTIAL` / `COMPLETED`) or `DRAFT` when all `quantity_received == 0`.
     - If `ordered.length === 0` (e.g., an empty PO only having unordered additions): `COMPLETED` if `any(items, i => i.quantity_received > 0)`, else `SENT`/`DRAFT`.
   - Note on `PurchaseInvoice`: `validatePoItemsAvailability` already checks `quantity_invoiced <= quantity_received`, so both over-delivered and unordered `PurchaseOrderItem` rows (`quantity_received > 0`, `unit_cost > 0`) are natively invoiceable and matchable in `PurchaseInvoice`!

---

### 4. Printing (`ClientOnly` Labels and Web Transfer Slip)

1. **Why SOAP `Create*PrintJob` stays out of scope.**
   - `CreateArticlePrintJob`, `CreateStorageInfoPrintJob`, `CreateArticleAcceptingContainerPrintJob`, `CreateArticleAcceptingLineItemPrintJob`, and `CreateCustomerOrderPrintJob` remain unsupported (`A10901`). ACP runs in Cloud Run and cannot push raw ZPL/ESC-POS jobs to local dealership printers.
   - Instead, autoscan supports **client-side Bluetooth/Wi-Fi label printing** directly from the Android device (`PrintingTarget = "ClientOnly"` across `ArticleConfiguration`, `ArticleAcceptingConfiguration`, `CustomerOrderConfiguration`, `StorageConfiguration`). `docs-site` (`AS-6b-5`) documents these exact `Settings-dmsendpoints.JSON` settings for the pilot customer.

2. **Web `StockTransfer` barcode & printable accompanying slip.**
   - Extend `StockTransferResponseDto` / `SerializedStockTransfer` with:
     - `scannerNumber: string` (`T:<transfer_number>`).
     - `scannerBarcodeSvg: string | null` (rendered via existing `code128Svg(scannerNumber, { height: 48, moduleWidth: 1.6 })`, `null` if non-Code-128-B characters appear, matching `salesOrderBarcode`).
     - `pickedQty: string` per `StockTransferLineResponseDto` (sum of open `StockTransferLinePick` quantities; `0.000` when none).
   - Add **`StockTransferScannerCard`** on `StockTransferDetail` (matching `SalesOrderScannerCard`, header `"Scanner-Code"`, displaying the Code 128 SVG and `T:<transfer_number>` text when `status` is `APPROVED` or `SHIPPED`, or whenever `scannerBarcodeSvg` is present — keeping it visible across statuses matches `SalesOrderScannerCard` and helps re-printing/audit).
   - Add **`StockTransferPrintSheet`** (A4 `@media print` portal following `InventoryCountPrintSheet`, triggered via `"Begleitschein drucken"` / `"Print slip"` in `StockTransferDetailHeader`):
     - Header: Transfer number (`transferNumber`), Code 128 SVG + `T:<transferNumber>`, From site → To site, Status & date.
     - Table: SKU, Article name, Requested qty, Approved qty, Picked / Shipped qty, Received qty, **Destination bin** (`toBinCode` / blank line to fill in), and **Source bin** column **only when `shouldShowSourceBinDetails` is true for the caller** (never print redacted `from_site` bin data for destination-only callers!).

---

## Requirements / Scenarios (WHEN/THEN)

1. **WHEN** a source-site parts clerk (`stock.transfer.read`) calls `GetCustomerOrderSummaries(Type="BranchOrder")` **THEN** approved same-GmbH transfers with `from_site_id = target.siteId` and `approved_qty > 0` are returned with `Number = "T:<transfer_number>"`, `DescriptiveNumber = "<transfer_number>"`, and `CustomerName = to_site.name`.
2. **WHEN** a plain order number without `W:`/`S:`/`T:` matches at least two of `WorkshopOrder`, `SalesOrder`, and `StockTransfer` (`APPROVED`, `from_site_id`) in `GetCustomerOrder` **THEN** the adapter refuses with `A10702`.
3. **WHEN** `UpdateCustomerOrderLineItem` raises `ActualQuantity` on a `BranchOrder` line **THEN** stock moves via `moveWithinSite` from `line.source_location_id` (if set, else default bin → free bins) to `KOM`, reserves on `KOM` via `AtpService.reserveOnHand`, writes `StockTransferLinePick`, keeps `StockTransfer.status = APPROVED`, and keeps `AtpService.reconcileStock` green.
4. **WHEN** `UpdateCustomerOrderLineItem` lowers `ActualQuantity` on a `BranchOrder` line **THEN** the delta is released LIFO from `KOM` back to each `StockTransferLinePick.source_location_id` and `AtpService.reconcileStock` stays green.
5. **WHEN** `UpdateCustomerOrderLineItem` on a `BranchOrder` exceeds `approved_qty` or lacks free stock (or lacks stock in frozen `line.source_location_id`) **THEN** the call refuses with `A20703` or `A20710` respectively and moves no stock.
6. **WHEN** `DeliverAllCustomerOrderLineItems` is called on a `BranchOrder` and one line lacks free stock **THEN** nothing is picked and `A20708` is returned.
7. **WHEN** `FinishCustomerOrder` is called on a `BranchOrder` where every `approved_qty > 0` line is fully picked onto `KOM` **THEN** `StockTransfer` transitions `APPROVED -> SHIPPED`, picks are marked consumed, `TRANSFER_OUT(KOM)` / `TRANSFER_IN(in_transit)` pairs are posted, `shipped_qty = approved_qty`, `source_location_id = KOM`, `shipped_by_user_id` is stamped, and realtime updates emit.
8. **WHEN** `FinishCustomerOrder` is called on a partially picked `BranchOrder` **THEN** `StockTransfer` stays `APPROVED`, picks stay reserved on `KOM`, and subsequent `GetCustomerOrder` / `InitCustomerOrder` show short-line `Warning` notices.
9. **WHEN** a web user runs `ship` on a partially picked `APPROVED` transfer **THEN** missing units move from the chosen `sourceLocationId` onto `KOM` and the full `approved_qty` ships to `in_transit` in one transaction.
10. **WHEN** a web user cancels an `APPROVED` transfer or clicks `"Kommissionierung zurücksetzen"` (`POST /api/stock-transfers/:id/release-picks`) **THEN** all open `StockTransferLinePick`s return to their source bins and reservations release.
11. **WHEN** `GetArticleAcceptingContainers` is called at `to_site` **THEN** eligible `PurchaseOrder`s (`purchase.order.read`) and `SHIPPED` same-GmbH `StockTransfer`s (`stock.transfer.read`, `Number = "T:<transfer_number>"`, `EnableAddingOfNewArticles = false`, source bins redacted) are returned.
12. **WHEN** a plain accepting container number matches both a PO and a shipped transfer at `target.siteId` **THEN** `Init`/`Get` refuses with `A10303`.
13. **WHEN** a target-site clerk receives stock on a `SHIPPED` transfer (`QuantityDifference > 0`, exact SKU match, `<= shipped_qty - returned_qty - received_qty`) **THEN** `dest_location_id` freezes on first receipt (`WE` with `PutawayLine.stock_transfer_line_id` if configured, else default bin, else General Bin), settlement ledger pairs post (`in_transit -> dest`), `ScannerWrite.stock_transfer_line_id` records the write, and `settleTransfer` moves `SHIPPED -> COMPLETED` when fully settled.
14. **WHEN** a clerk sends `QuantityDifference < 0`, an unordered article, or `> open shipped_qty` on a `SHIPPED` transfer container **THEN** the call refuses with `A20306`, `A20304`, or `A20302` respectively.
15. **WHEN** a site with a receiving bin `WE` receives a `SHIPPED` transfer and opens `ArticleStoring` **THEN** `GetArticleStoringContainers` shows `T:<transfer_number>` with `VendorName = from_site.name` and `PutArticleIntoStorageForLineItem` / `PutArticlesIntoStorages` moves the stock `WE -> bin`.
16. **WHEN** a clerk scans an over-delivery on a PO (`SENT`, `PARTIAL`, or `COMPLETED`, including reserved lines) **THEN** only open reservation remainder stages to the job tote, excess books into free stock (`WE` / default bin / General Bin) at `poItem.unit_cost` with its own `ScannerReceipt`, and a `Warning` notice appears.
17. **WHEN** a clerk scans an unordered catalog article on a PO (`UpdateAcceptedArticleQuantity`) with `VendorArticle.last_cost > 0` or `CatalogItem.cost_price > 0` **THEN** a `quantity = 0` (`HasTargetQuantity = false`) `PurchaseOrderItem` is created/reused at that cost, stock posts to free stock, and `determinePostReceiptStatus` / `recomputePurchaseOrderStatus` keeps the PO `PARTIAL` until all `quantity > 0` lines are fulfilled.
18. **WHEN** a clerk scans an unordered catalog article on a PO where neither `VendorArticle.last_cost` nor `CatalogItem.cost_price` is `> 0` **THEN** the call refuses with `A20307` and posts nothing.
19. **WHEN** any scanner operation targets a cross-GmbH transfer (`from_site.legal_entity_id !== to_site.legal_entity_id`) or lacks the required site/role permission **THEN** it is refused with a type-2 conflict or `A30904` respectively; `TransferArticle` across sites stays refused (`A20103`).
20. **WHEN** a user views `StockTransferDetail` in the web app **THEN** `StockTransferScannerCard` displays the Code 128 `T:<transfer_number>` barcode and `"Begleitschein drucken"` prints an A4 slip that omits source bins for destination-only users.

---

## Database Impact

### New Tables / Columns

| Table                                                 | Column                    | Type            | Nullable | Notes                                                                                                           |
| ----------------------------------------------------- | ------------------------- | --------------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| `stock_transfer_line_picks` (`StockTransferLinePick`) | `id`                      | `String (uuid)` | No       | PK                                                                                                              |
| `stock_transfer_line_picks`                           | `tenant_id`               | `String`        | No       | FK -> `tenants(id)`                                                                                             |
| `stock_transfer_line_picks`                           | `site_id`                 | `String`        | No       | `from_site_id` of transfer                                                                                      |
| `stock_transfer_line_picks`                           | `stock_transfer_line_id`  | `String`        | No       | FK `(tenant_id, stock_transfer_line_id) -> stock_transfer_lines(tenant_id, id)` (`onDelete: Cascade`)           |
| `stock_transfer_line_picks`                           | `catalog_item_id`         | `String`        | No       | FK `(tenant_id, catalog_item_id) -> catalog_items(tenant_id, id)`                                               |
| `stock_transfer_line_picks`                           | `source_location_id`      | `String`        | No       | FK `(tenant_id, site_id, source_location_id) -> storage_locations(tenant_id, site_id, id)`                      |
| `stock_transfer_line_picks`                           | `pick_location_id`        | `String`        | No       | FK `(tenant_id, site_id, pick_location_id) -> storage_locations(tenant_id, site_id, id)` (`KOM`)                |
| `stock_transfer_line_picks`                           | `quantity`                | `Decimal(10,3)` | No       | Picked quantity                                                                                                 |
| `stock_transfer_line_picks`                           | `released_quantity`       | `Decimal(10,3)` | No       | Default `0`                                                                                                     |
| `stock_transfer_line_picks`                           | `consumed_quantity`       | `Decimal(10,3)` | No       | Default `0` (set on ship)                                                                                       |
| `stock_transfer_line_picks`                           | `user_id`                 | `String`        | Yes      | FK -> `users(id)` (`onDelete: SetNull`)                                                                         |
| `stock_transfer_line_picks`                           | `createdAt` / `updatedAt` | `DateTime`      | No       | Timestamps; indexes `(tenant_id)`, `(stock_transfer_line_id)`, `(tenant_id, pick_location_id, catalog_item_id)` |

### Modified Tables

| Table                             | Change                                                                                                                                                                                                                                                                                                                      | Migration Required?                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `putaway_lines` (`PutawayLine`)   | Make `purchase_order_item_id` nullable; add nullable `stock_transfer_line_id String?` with FK `(tenant_id, stock_transfer_line_id) -> stock_transfer_lines(tenant_id, id)`, `@@unique([tenant_id, stock_transfer_line_id])`, and SQL `CHECK ((purchase_order_item_id IS NOT NULL) <> (stock_transfer_line_id IS NOT NULL))` | Yes (expand/contract-safe in one migration since `putaway_lines` only holds PO rows) |
| `scanner_writes` (`ScannerWrite`) | Add nullable `stock_transfer_line_id String?` (no FK, matching `purchase_order_item_id` / `putaway_line_id`) + index if helpful for duplicate hints                                                                                                                                                                         | Yes                                                                                  |

### Deletion Policy & Tenant Restore Impact

- Update `docs/deletion-policy.md`:
  - Add **`StockTransferLinePick`**: `No direct delete` (audit/pick trail managed by `StockTransfer` lifecycle; open picks release on cancel or `"Kommissionierung zurücksetzen"`).
  - Update **`StorageLocation`**: soft-delete (`deletedAt`) must also be **blocked** while any open `StockTransferLinePick` (`quantity - released_quantity - consumed_quantity > 0`) references it as `source_location_id` or `pick_location_id`.
  - **`Site` deactivation**: already blocked while any `StockTransfer` is `APPROVED`/`SHIPPED` or `quantity_reserved > 0` on `KOM`.
- Regenerate `tools/tenant-restore/` manifest and verify `npm run tenant-restore:verify` passes after schema changes.

---

## API and SOAP Contract Changes

### New / Modified REST Endpoints

| Method     | Route                                    | Change / Request / Response                                                                                                                                                                                                                                               | Auth                                                  |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `POST`     | `/api/stock-transfers/:id/release-picks` | Body: `{ lineId?: string; expectedVersion: number }`. Releases open `KOM` picks back to `source_location_id`. Returns `StockTransferResponseDto`.                                                                                                                         | `stock.transfer.ship` + active `from_site` membership |
| `GET/POST` | `/api/stock-transfers*`                  | `StockTransferResponseDto` adds `scannerNumber: string` and `scannerBarcodeSvg: string \| null`. `StockTransferLineResponseDto` adds `pickedQty: string` (safe to expose; `sourceLocationId` / `fromBinCode` / `fromBinName` stay redacted for destination-only callers). | Existing (`stock.transfer.*`)                         |
| `POST`     | `/api/stock-transfers/:id/ship`          | Consumes any open `StockTransferLinePick`s on `KOM`; tops up partial picks from supplied `sourceLocationId` onto `KOM` before shipping `approved_qty` to `in_transit`.                                                                                                    | Existing (`stock.transfer.ship`)                      |
| `POST`     | `/api/stock-transfers/:id/cancel`        | Releases open `StockTransferLinePick`s on `KOM` back to `source_location_id` atomically before `CANCELLED`.                                                                                                                                                               | Existing (`stock.transfer.cancel`)                    |

### `SCANNER_OPERATION_TABLE` Changes (`apps/core-api/src/permissions/operation-table.scanner.ts`)

| Operation                                                                                                                                        | Updated Permissions (`selectedByInput: true`)                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `GetCustomerOrderSummaries`, `GetCustomerOrder`                                                                                                  | `['workshop.order.read', 'sales.order.read', 'stock.transfer.read']`                                   |
| `InitCustomerOrder`, `UpdateCustomerOrderLineItem`, `DeliverAllCustomerOrderLineItems`, `FinishCustomerOrder`, `AddCustomerOrderArticleLineItem` | `['workshop.parts.pick', 'sales.order.update', 'stock.transfer.ship']`                                 |
| `GetArticleAcceptingContainers`, `GetArticleAcceptingContainerSummaries`                                                                         | `['purchase.order.read', 'stock.transfer.read']` (handler filters results per permitted document kind) |
| `InitArticleAcceptingContainer`, `UpdateAcceptedArticleQuantity`, `UpdateAcceptedArticleQuantityForLineItem`, `FinishArticleAcceptingContainer`  | `['purchase.order.receive', 'stock.transfer.receive']`                                                 |
| `GetArticleStoringContainers`                                                                                                                    | `['purchase.order.read', 'stock.transfer.read']` (handler filters results per permitted document kind) |

### New Scanner Business Error Codes (`locales/{de,en}/integrations.json`)

| Code                   | Key / Scope      | Technical `Message` (EN)                                              | `DisplayMessage` intent (DE / EN)                                                                                                             |
| ---------------------- | ---------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `A10303`               | `ACCEPTING`      | `The number belongs to a purchase order and a stock transfer.`        | Prompt user to scan the `T:` barcode of the transfer / PO document.                                                                           |
| `A20306`               | `ACCEPTING`      | `Stock transfer corrections and returns must be done in the web app.` | `"Korrekturen und Rücksendungen einer Umlagerung erfolgen im Web."` / `"Stock transfer corrections and returns must be done in the web app."` |
| `A20307`               | `ACCEPTING`      | `The unordered article has no positive purchase cost.`                | `"Kein Einkaufspreis hinterlegt. Position zuerst im Web anlegen."` / `"No purchase cost configured. Add the line in the web app first."`      |
| `A20711`               | `CUSTOMER_ORDER` | `Parts cannot be added to a stock transfer.`                          | `"Teile in der Umlagerung im Web hinzufügen."` / `"Add parts in the stock transfer."`                                                         |
| `A10702` (text update) | `CUSTOMER_ORDER` | `The number matches multiple order types.`                            | Update existing DE/EN copy to cover workshop, sales, and transfer orders cleanly.                                                             |

---

## UX Compliance and Component Design

### UX Compliance

- Page-level actions (`Approve`, `Reject`, `Cancel`, `Ship`, `Receive`, `Return`, `"Kommissionierung zurücksetzen"`, `"Begleitschein drucken"`) remain **top-right aligned** in `StockTransferDetailHeader` via the action registry (`createStockTransferDetailActions`).
- No ad-hoc lucide `Info` icon imports: any scanner/redaction guidance uses `InfoHint` (`apps/core-web/src/components/ui/info-hint.tsx`) placed next to headings, never inside them.
- Real-time sync: `emitStockTransferUpdated` already notifies both endpoint site rooms and active members; `StockTransferDetail` queries invalidate automatically when `release-picks` or scanner `BranchOrder`/`Accepting` writes commit.
- Mobile (375 px) and desktop (1280 px): `StockTransferScannerCard` and line picked-quantity readouts render cleanly without horizontal overflow (`>= 44 px` touch targets on action buttons).

### Component Design

| Component                                                 | Location                                                               | Purpose                                                                                                                                                                                                  |
| --------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `StockTransferScannerCard`                                | `apps/core-web/src/pages/stock-transfers/StockTransferScannerCard.tsx` | Displays Code 128 SVG + `T:<transferNumber>` under card `"Scanner-Code"` (`data-testid="stock-transfer-barcode"`), mirroring `SalesOrderScannerCard`.                                                    |
| `StockTransferPrintSheet`                                 | `apps/core-web/src/pages/stock-transfers/StockTransferPrintSheet.tsx`  | A4 `@media print` sheet rendered via `createPortal` (`window.print()`) with `T:` barcode, route, lines, picked/shipped/received columns, and conditional `shouldShowSourceBinDetails` source-bin column. |
| `StockTransferDetailHeader` & `stock-transfer-actions.ts` | `apps/core-web/src/pages/stock-transfers/` & `features/actions/`       | Adds `"Kommissionierung zurücksetzen"` (`releasePicks`, shown when `status === APPROVED && hasPickedLines && canShip`) and `"Begleitschein drucken"` (`printSlip`).                                      |
| `StockTransferLinesCard`                                  | `apps/core-web/src/pages/stock-transfers/StockTransferLinesCard.tsx`   | Shows `pickedQty` column/badge on `APPROVED` lines (when `pickedQty > 0`) and disables/pre-fills ship source bin info accordingly.                                                                       |

---

## Testing Plan

- **Contract tests:** Extend `contract-conformance` / order & accepting contract specs to assert `BranchOrder` summaries/orders, `T:` transfer accepting containers (including `Vendor`, `EnableAddingOfNewArticles`), and PO unordered lines (`HasTargetQuantity = false`) conform strictly to `apps/core-api/test/fixtures/autoscan/contract-types.json`.
- **Backend Postgres e2e:**
  - `BranchOrder` picking, partial picking, `DeliverAll`, LIFO release, `FinishCustomerOrder` auto-ship vs short keep-open, web `ship` top-up, `cancel` release, `release-picks`, `A10702`, `A20703`, `A20704`, `A20708`, `A20710`, `A20711`, cross-GmbH refusal, and `from_site` permission matrix.
  - Shipped-transfer accepting & put-away (`T:` prefix, 2-table `A10303`, `New`/`Edited`/`Finished` summaries, source-bin redaction, exact SKU match, `A20306` negative scan refusal, `A20304`, `A20302`, `dest_location_id` freeze, `WE` + `PutawayLine` + `ArticleStoring`, `settleTransfer` completion, `ScannerWrite` duplicate hints).
  - PO over-deliveries & unordered catalog articles (`EnableAddingOfNewArticles = true`, `COMPLETED` PO receivability, reserved-line excess split to free stock, `VendorArticle.last_cost` vs `CatalogItem.cost_price`, `A20307` refusal, unordered line hide-when-zeroed, `determinePostReceiptStatus` / `recomputePurchaseOrderStatus` unit + e2e tests, and `InventoryValuation` tests).
  - Concurrency & invariants: parallel scans / web ship races keep `verifyLedgerIntegrity` and `AtpService.reconcileStock` green.
- **Frontend & Docs:**
  - Vitest tests for `StockTransferScannerCard`, `StockTransferPrintSheet` (including source-bin redaction for dest-only callers), and `StockTransferLinesCard` / `stock-transfer-actions`.
  - Playwright screenshots at 375 px and 1280 px covering `StockTransferScannerCard`, picked line state, `"Kommissionierung zurücksetzen"`, and print sheet DOM state.
  - `npm run docs:verify-site` and `npm run i18n:check` / `npm run error-codes:check` in `AS-6b` PRs.

---

## AS-6b Ticket Cut (`AUT-1207`)

Slice `AUT-1207` into five focused vertical implementation tickets; none may touch real customer names and all must maintain cross-GmbH refusal and `A20103`.

### 1. `AS-6b-1`: Transfer picks on `KOM` (`StockTransferLinePick`, API & ATP invariant)

- **Scope / Context:** Backend foundation for picking `APPROVED` `StockTransfer`s onto `from_site`'s `KOM` bin and shipping/cancelling/releasing them cleanly.
- **Technical Notes:**
  - Migration adding `StockTransferLinePick` (`stock_transfer_line_picks`) with composite tenant/site FKs; update `docs/deletion-policy.md` and `tools/tenant-restore/` (`npm run tenant-restore:verify`).
  - New `StockTransferPickService` (`setPickedTotals` / `releaseLinePicks` / `consumePicksForShip`), honouring frozen `line.source_location_id` when set, else default bin → free bins.
  - Extend `AtpService.reconcileStock` to sum open `StockTransferLinePick`s.
  - Extend `StockTransferMutationService.ship` (top-up partial picks onto `KOM` and ship `approved_qty` to `in_transit`) and `cancel` (release open picks).
  - Add `POST /api/stock-transfers/:id/release-picks` (`stock.transfer.ship`, `from_site` membership).
  - Add `scannerNumber` (`T:<transfer_number>`), `scannerBarcodeSvg` (`code128Svg`), and line `pickedQty` to `StockTransferResponseDto` + serializer (`includeSourceBin` redaction preserved); regenerate OpenAPI types if applicable.
- **Scenarios / AC:** Pick onto `KOM`, LIFO release, `AtpService.reconcileStock` passes, partial pick + web `ship` top-up succeeds, `cancel` releases picks, `release-picks` resets picks, cross-GmbH / dest-only caller stays refused, `StorageLocation` soft-delete blocked while open picks reference it.
- **Dependencies:** Blocks `AS-6b-2` and `AS-6b-5`.
- **Risk:** `high` (Prisma schema/migration + ATP reservation invariant + `stock-transfer` ledger paths).

### 2. `AS-6b-2`: Scanner `BranchOrder` (`CustomerOrder` adapter for `APPROVED` transfers)

- **Scope / Context:** Expose `Type = "BranchOrder"` in the autoscan SOAP `CustomerOrder` module at `from_site`.
- **Technical Notes:**
  - Extend `order-number.ts` (`T:` prefix), `order-read.service.ts` (3-table plain lookup + `A10702`, `BranchOrder` summaries/load), `order-write.service.ts` (`BranchOrder` write routing, `A20711` on `AddCustomerOrderArticleLineItem`), and `order-serializer.ts` (`T:` number, `to_site.name`, short-line `Warning` notices on `APPROVED` transfers with `pickedQty > 0`).
  - Auto-ship (`APPROVED -> SHIPPED`) in `FinishCustomerOrder` **only** when every `approved_qty > 0` line is fully picked; short transfers stay `APPROVED` on `KOM`.
  - Update `SCANNER_OPERATION_TABLE` (`stock.transfer.read` / `stock.transfer.ship`, `selectedByInput: true`), `GetArticles.CustomerOrderReservations` (`T:` open picks), and `locales/{de,en}/integrations.json` (`A20711`, `scanner.orders.branchOrder`, updated `A10702` text).
- **Scenarios / AC:** Summaries/Get/Init/Update/DeliverAll/Finish (full auto-ship vs partial keep-open), 3-table plain collision `A10702`, `A20703`, `A20704`, `A20708`, `A20710`, `A20711`, cross-GmbH type-2, `stock.transfer.*` permission checks, contract conformance + Postgres concurrency e2e.
- **Dependencies:** Blocked by `AS-6b-1`.
- **Risk:** `high` (`permissions/operation-table.scanner.ts` touched).

### 3. `AS-6b-3`: Scanner shipped-transfer accepting & put-away (`to_site`)

- **Scope / Context:** Receive `SHIPPED` same-GmbH transfers as `T:` containers in `ArticleAccepting` and optionally put them away from `WE` in `ArticleStoring`.
- **Technical Notes:**
  - Migration updating `PutawayLine` (nullable `purchase_order_item_id`, nullable `stock_transfer_line_id` + unique + SQL XOR `CHECK`) and adding nullable `ScannerWrite.stock_transfer_line_id`; update `tools/tenant-restore/`.
  - Extend `accepting-read.service.ts`, `accepting-write.service.ts`, `accepting-handlers.ts`, `accepting-serializer.ts`, and `accepting-errors.ts` for `T:` transfer containers (`EnableAddingOfNewArticles = false`, 2-table plain lookup `A10303`, `New`/`Edited`/`Finished` summaries, exact SKU match, `A20306` negative-scan refusal, `A20304`, `A20302`, `dest_location_id` freeze via `WE` / default / General Bin, settlement ledger posting + `settleTransfer`, source-bin redaction, cross-GmbH refusal).
  - Extend `storing-read.service.ts`, `storing-write.service.ts`, `storing-handlers.ts`, and `putaway-line.ts` so `T:` transfer `PutawayLine`s work in `ArticleStoring`.
  - Update `SCANNER_OPERATION_TABLE` (`purchase.order.*` + `stock.transfer.*`, handler filtering per permission) and `locales/{de,en}/integrations.json`.
- **Scenarios / AC:** Receive full & partial `T:` transfer, `WE` + `ArticleStoring` put-away, `New`/`Edited`/`Finished` summaries, `A10303`, `A20306`, `A20304`, `A20302`, source-bin redaction, cross-GmbH refusal, `ScannerWrite` duplicate hints, `verifyLedgerIntegrity` + valuation unchanged.
- **Dependencies:** Independent of `AS-6b-1`/`AS-6b-2` (coordinate migration timestamps if worked in parallel).
- **Risk:** `high` (Prisma schema/migration + `permissions/`).

### 4. `AS-6b-4`: Scanner PO over-deliveries & unordered catalog articles in accepting

- **Scope / Context:** Enable `EnableAddingOfNewArticles = true` on PO accepting containers and support over-deliveries and positively costed unordered catalog articles.
- **Technical Notes:**
  - Allow scanner PO accepting on `SENT`, `PARTIAL`, and `COMPLETED` POs while `Site.is_active`.
  - Allow over-delivery in scanner PO accepting path (keep web `receiveItems` strict unless opted in); split allocated `PartsReservation` lines so only `openToStage` enters the job tote and any excess posts as free stock (`WE` / default / General Bin) with its own `ScannerReceipt`.
  - Implement unordered `CatalogItem` match (including supersession) on `UpdateAcceptedArticleQuantity`: resolve cost from newest `VendorArticle.last_cost > 0`, else `CatalogItem.cost_price > 0`, else refuse `A20307`; reuse or append `quantity = 0` `PurchaseOrderItem` (`HasTargetQuantity = false`), hide when reversed back to `quantity_received == 0`.
  - Update `determinePostReceiptStatus` and `recomputePurchaseOrderStatus` so `COMPLETED` is determined by ordered lines (`quantity > 0`), with fallback to `totalReceived > 0` when a PO has only unordered lines.
  - Add over-delivery & unordered `Warning` notices and `locales/{de,en}/integrations.json` strings (`A20307`).
- **Scenarios / AC:** Over-delivery on `PARTIAL` and `COMPLETED` POs, reserved-line over-delivery splits cleanly to free stock + reverses cleanly via `AS-2b`, unordered `VendorArticle.last_cost` and `CatalogItem.cost_price` receipts + moving-average valuation check, `A20307` refusal when no positive cost exists, PO status stays `PARTIAL` when unordered items arrive before all ordered lines are complete.
- **Dependencies:** Independent of `AS-6b-1..3`.
- **Risk:** `medium` / `high` (touches `apps/core-api/src/purchase/` and moving-average valuation tests).

### 5. `AS-6b-5`: Web transfer barcode card, picked-line UI, print slip & `docs-site`

- **Scope / Context:** Web UI for `T:` barcode scanning, pick visibility/reset, A4 transfer accompanying slip, and updated `docs-site` guides.
- **Technical Notes:**
  - Add `StockTransferScannerCard` (`Scanner-Code` with Code 128 `T:` SVG), `StockTransferPrintSheet` (`"Begleitschein drucken"` / `"Print slip"`, `window.print()`, redacting source bins for dest-only callers), picked quantity column/badge on `StockTransferLinesCard`, and `"Kommissionierung zurücksetzen"` action in `stock-transfer-actions.ts` / `StockTransferDetailHeader.tsx` calling `POST /api/stock-transfers/:id/release-picks`.
  - Add DE/EN translations in `locales/{de,en}/inventory.json`.
  - Update `docs-site/integrations/autoscan.mdx`, `docs-site/en/integrations/autoscan.mdx`, `docs-site/workflows/stock-transfers.mdx`, and `docs-site/en/workflows/stock-transfers.mdx` with `BranchOrder` (`CustomerOrderTaskTypes`), `ArticleAcceptingConfiguration` flags (`EnableAddingOfNewArticles`, `AllowActualQuantityToBeMoreThanTargetQuantity`), `PrintingTarget = "ClientOnly"` recommendation, and transfer slip / `KOM` pick workflow.
- **Scenarios / AC:** `StockTransferScannerCard` & `StockTransferPrintSheet` unit + Playwright tests at 375 px / 1280 px (source bin hidden on dest-only print), `"Kommissionierung zurücksetzen"` resets `pickedQty`, `npm run i18n:check` and `npm run docs:verify-site` pass.
- **Dependencies:** Blocked by `AS-6b-1`.
- **Risk:** `low` / `medium` (UI + docs only; remember PR `Screenshots:` attachments).

---

## References

- [ADR-0044: autoscan Warehouse Scanner Integration via the DMS SOAP Contract](../../01-ADR/2026-12-05-autoscan-scanner-integration.md)
- [ADR-0022: Site Is Request-Scoped Operational Ownership](../../01-ADR/2026-08-31-site-operational-scope.md)
- [ADR-0002: Ledger-Based Inventory System](../../01-ADR/2026-04-12-ledger-based-inventory.md)
- [Deletion Policy](../../../../docs/deletion-policy.md)

---

## Linear Tracking

| Field     | Value                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project   | Lager-Scanner: autoscan-Integration                                                                                                                                                       |
| Milestone | Phase 6                                                                                                                                                                                   |
| Issues    | [AUT-1206](https://linear.app/auto-core-platform/issue/AUT-1206) (Spec), [AUT-1207](https://linear.app/auto-core-platform/issue/AUT-1207) (Implementation umbrella: `AS-6b-1`..`AS-6b-5`) |
