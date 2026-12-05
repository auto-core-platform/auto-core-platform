---
title: "ADR-0044: autoscan Warehouse Scanner Integration via the DMS SOAP Contract"
date: "2026-12-05"
status: proposed
deciders: "Product Owner, Engineering Team"
tags:
  - adr
  - inventory
  - integration
  - tyre-storage
  - auth
  - multi-tenancy
  - audit
---

# ADR-0044: autoscan Warehouse Scanner Integration via the DMS SOAP Contract

## Status

**Proposed — 2026-12-05.** Fit review and target design, revised after an architecture review of the open questions (see "Review resolutions"). This ADR changes no product code; section 13 splits the work into tickets.

**Amends (only when accepted):**

- [ADR-0022](2026-08-31-site-operational-scope.md) ruling 7: a scanner request runs in a site chosen by server-side configuration, not by the session's active site (section 3).
- [Tyre storage spec](../02-Feature-Specs/Workshop/tyre-storage.md): "barcode scanning" leaves the non-goals (section 9).
- [ADR-0002](2026-04-12-ledger-based-inventory.md): reserved stock also covers sales order picks (section 10).

**Does not amend** [ADR-0026](2026-10-09-public-api-keys.md) or [ADR-0042](2026-12-04-public-api-write-scopes-and-webhooks.md). The scanner is not a public API partner (section 2).

Builds on [ADR-0002](2026-04-12-ledger-based-inventory.md) (ledger), [ADR-0013](2026-04-15-row-level-multi-tenancy.md), [ADR-0015](2026-05-26-audit-tracing-and-operational-logging.md) and [ADR-0011](2026-04-12-atomic-status-transition-guards.md).

## Context

autoscan (AUTOSCAN GmbH) is an Android scanner app and a server, the _autoscan Service_. A DMS connects by implementing autoscan's DMS contract. Sources, read on 2026-12-05:

- Contract reference service and WSDL: `https://contract.autoscan.app/DmsEndpointService.asmx?WSDL`
- Contract docs: `https://docs.autoscan.app/dms-contract/` (modules, guidelines, changelog)
- Endpoint configuration: `https://docs.autoscan.app/cloud-api/guides/dms-endpoint/`

### What the contract is

- **Direction.** The autoscan Service calls **us**. We host a SOAP 1.1 service named `DmsEndpointService`, target namespace `http://autoscan.cssteam.at`. We never call autoscan.
- **Shape.** About 60 operations. Each one takes a single `request` element and returns `<Op>Result`.
- **Every request** extends `RequestBase`: `AuthenticationToken` (guid), `InstallationId` (guid), `UserId`, `StorageLocation`, `EndpointIdentifier`.
- **Every response** extends `ResponseBase`: `StatusCode`, `Message`, `DisplayMessage`.
  - A business error is HTTP 200 with a non-zero `StatusCode`, formatted `[D][T][CC][II]`:
    - `D` is a one-letter DMS id. `B`, `C`, `D`, `E` and `P` are reserved.
    - `T` is the type: `1` bad request, `2` processing error, `3` configuration error, `4` not found.
  - Success is `StatusCode` `0`.
  - HTTP errors and SOAP faults also count as errors, but the scanner then shows no detail.
- **Authentication.** The autoscan Service sends HTTP Basic credentials (a service user, or a per-scanner-user DMS user). It also sends a fixed `AuthenticationToken` guid in every body, which the DMS must compare. Azure service-to-service OAuth and Windows auth are alternatives; we do not need them.
- **Mandatory fields.** The WSDL marks many mandatory fields `minOccurs=0`. The docs rule: every field is mandatory unless tagged _Optional_. autoscan ≥ 19.0 validates this.
- **No idempotency key.** Writes such as `UpdateAcceptedArticleQuantity.QuantityDifference` are deltas.
- **autoscan-side configuration.** Barcode regexes, tyre profile and DOT-age thresholds, and which modules are on are all configured in autoscan, per endpoint, in `Settings-dmsendpoints.JSON`.

### Modules requested and their operations

Operations in **bold** are the ones autoscan requires for the minimal version of a feature.

| Request                              | autoscan module                             | Operations                                                                                                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Article accepting                    | Article Accepting                           | **`GetArticleAcceptingContainers`**, **`InitArticleAcceptingContainer`**, **`UpdateAcceptedArticleQuantity`**, **`UpdateAcceptedArticleQuantityForLineItem`**, `FinishArticleAcceptingContainer`, `GetArticleAcceptingContainerSummaries`                                                           |
| Storing                              | Article Storing                             | **`GetArticleStoringContainers`**, **`PutArticleIntoStorageForLineItem`**, `PutArticlesIntoStorages`, `GetArticleStoringContainerSummaries` (`PutArticleIntoStorage` is deprecated, so we leave it out)                                                                                             |
| Bin to bin, location to location     | Article Information and Storage Information | **`GetArticles`**, **`TransferArticle`** (`FromStorageCode`, `ToStorageCode`, `ToStorageLocation`, `Quantity`, `SetAsDefault`), **`UpdateStorageForArticle`**, `RemoveStorageAssignmentFromArticle`, **`GetStorageInfo`**, `RemoveArticleFromStorage`                                               |
| Tyre module                          | Depot Order ("tire hotel")                  | **`GetDepotOrders`**, **`GetDepotOrderStorageInfo`**, **`AssignStorageToDepotOrder`**, **`RemoveDepotOrderFromStorage`**, **`RecordTireConditionsForDepotOrder`**, **`RecordWheelSetSpecificationForDepotOrder`**                                                                                   |
| Inventory acquisition                | Inventory                                   | **`GetInventoryAcquisition`**, **`InitInventoryAcquisition`** (only when `SupportsInit`), `AddInventoryAcquisitionLineItem` (only when `SupportsAddLineItem`), **`UpdateInventoryAcquisitionLineItem`** (absolute count, ≥ 0), **`FinishInventoryAcquisition`**, `GetInventoryAcquisitionSummaries` |
| Customer orders (sales and workshop) | Customer Order                              | **`GetCustomerOrder`**, **`InitCustomerOrder`**, **`UpdateCustomerOrderLineItem`** (absolute `ActualQuantity`), **`AddCustomerOrderArticleLineItem`**, **`FinishCustomerOrder`**, `DeliverAllCustomerOrderLineItems`, `GetCustomerOrderSummaries` (by `Type`)                                       |
| Always                               | General                                     | `GetHealth`                                                                                                                                                                                                                                                                                         |

**Out of scope:** Picking, Packing, `GetCustomer` / `CreateCustomerOrder` (counter sales started on the scanner, section 10), all `Create*PrintJob` operations, article lists, and lot tracking (we answer `LotTracking.ExpirationDateMode = None`). An unsupported operation returns a type-1 business error, never a 500.

### How the product fits today

| autoscan concept                                                     | Product today                                                                                                                                                            | Fit                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Article (`Number`, `Codes[]`)                                        | `CatalogItem` (`sku`, `ean`, `oem_numbers`)                                                                                                                              | Good. `Number` = `sku`; `Codes` = `ean` plus `oem_numbers`.                                |
| Storage (`Code`)                                                     | `StorageLocation` (`code`, unique per tenant and site), types `bin` / `staging_tote` hold stock                                                                          | Good.                                                                                      |
| `RequestBase.StorageLocation` (the "Lager")                          | `Site` (`code`) and `warehouse` root locations inside it                                                                                                                 | Good. One autoscan storage location maps to a site plus an optional warehouse (section 3). |
| Stock per storage, transferable quantity                             | `InventoryStock.quantity_on_hand − quantity_reserved`                                                                                                                    | Good.                                                                                      |
| Transfer bin → bin, warehouse → warehouse                            | **Missing.** Only cross-site `StockTransfer` (ADR-0022) and workshop picking write `TRANSFER_*` rows.                                                                    | New same-site bin move (section 6).                                                        |
| Default storage of an article (`TargetStorageCodes`, `SetAsDefault`) | **Missing.**                                                                                                                                                             | New per-site default bin (section 6).                                                      |
| Accepting container                                                  | `PurchaseOrder` with `SENT` / `PARTIAL` status and `PurchaseReceiptService.receiveItems`                                                                                 | Good. Receipt already routes reserved lines into job totes.                                |
| Storing container (received, not yet put away)                       | **Missing.** Receipts land directly in the "General Bin", and that bin is resolved for the tenant's default site, not the receipt's site (bug).                          | Default-bin receipt; opt-in receiving bin and put-away lines (section 7).                  |
| Inventory acquisition                                                | **Missing.** Only manual `ADJUSTMENT` rows with reason `INVENTORY_COUNT`.                                                                                                | New count sessions (section 8).                                                            |
| Depot order (tyre hotel)                                             | `TyreSet`, `TyreSetEvent`, `TyreMeasurement` / `TyreWheelReading`. The `tyre_qr_scan_enabled` flag (AUT-1132) exists but nothing uses it.                                | Good. It needs a scannable number (section 9).                                             |
| Customer order: parts sale                                           | `SalesOrder` / `SalesOrderItem`. Stock leaves only at invoicing (`SALE_ISSUE` in `invoice-inventory.helpers.ts`), taken from unreserved stock in whichever bins have it. | Partly. No picked quantity and no pick location (section 10).                              |
| Customer order: workshop order                                       | `WorkshopOrder` → `WorkshopTask` (job) → `WorkshopTaskLineItem` with `PartsReservation`. `WorkshopPickPartsService.pickParts` moves parts into the order's staging tote. | Good. The scanner issue is the existing pick (section 10).                                 |
| Caller identity                                                      | Firebase session (a user) or tenant API key (read-only, or human-gated writes under ADR-0042)                                                                            | **Neither fits** (section 2).                                                              |
| Site of a request                                                    | Session `User.active_site_id` only (ADR-0022 ruling 7)                                                                                                                   | **Conflict** (section 3).                                                                  |

## Decision

The open questions of the first draft were discussed in an architecture review on 2026-12-05. The answers are written into the sections below. "Review resolutions" at the end summarises them; the product owner can still override any of them.

### 1. One inbound SOAP endpoint, as an adapter over existing services

- **Endpoint.** `POST /api/integrations/autoscan/soap`, which is the URL configured in autoscan. It is `@Public()` for the session guard and has its own guard (section 2). The operation is dispatched from the body's first child element; `SOAPAction` is cross-checked. The endpoint does not serve a WSDL: autoscan uses its own copy.
- **XML handling.** A pinned `fast-xml-parser` (already in the lockfile transitively; it becomes a direct dependency) with entity expansion and DTDs off, plus a body-size cap. Responses come from typed serializers per operation. We do not use a generic SOAP framework: we need one binding, and its dynamic WSDL handling is attack surface we do not want.
- **Business errors.** A domain error maps to HTTP 200 with `StatusCode` `A<T><CC><II>`. Our DMS letter is `A`, which is unreserved.
  - `T`: `1` for a malformed or contract-invalid request; `2` for a business conflict (422/409 domain errors, insufficient stock, wrong status); `3` when the integration is disabled, the site is not mapped or the user is not linked; `4` when an article, storage, container, count or depot order is not found.
  - `CC`: one context per module: `01` article, `02` storage, `03` accepting, `04` storing, `05` inventory, `06` depot order, `07` customer order, `09` auth/config.
  - `Message` is technical and in English. `DisplayMessage` is localized (de/en, from the linked user's locale) through `locales/*/integrations.json`.
- **Auth failures and unexpected exceptions.** A failed authentication is HTTP 401 with no body detail. An unexpected exception is a SOAP fault with a trace id; stack traces never leak.
- **No business logic in the adapter.** The adapter maps contract ↔ domain and calls domain services: the ledger, purchase receipt, the new bin-move, receipt-correction, count and sales-pick services, workshop picking and tyre storage. The same services back the web UI, so the scanner and the browser cannot drift.
- **Cold starts.** The API runs with `--min-instances 0` today, and a cold start can take longer than autoscan's client timeout. A client timeout is the most likely cause of a repeated write (section 7), so the API moves to `--min-instances 1` before the integration goes live.

### 2. Principal: a scanner integration acting for a linked staff user

The scanner is not an ADR-0026 API key. Its writes must not go through ADR-0042's human-gated propose pipeline: a person is standing at the shelf with the scanner, and every scan must post now. Instead:

- **`ScannerIntegration`.** At most one per tenant per provider (`provider = AUTOSCAN`). It holds:
  - the Basic username and a scrypt hash of the access key (same pepper scheme as ADR-0026);
  - a hash of the `AuthenticationToken`;
  - `enabled_modules[]`;
  - `revoked_at` / `rotated_at` and a request budget.
  - Both secrets are compared in constant time. A request must pass **both** checks, and the tenant comes only from the matched integration.
- **`ScannerInstallation`.** One row per autoscan `InstallationId`, with the storage-location mappings that installation may use (section 3). An unknown `InstallationId` is a type-3 error. This stops one branch's installation from acting on another branch's site when a dealer group runs one installation per branch.
- **`ScannerUserLink`.** Maps autoscan `UserId` to a tenant `User`.
  - Every write runs **as that user**. The ledger's `created_by_user_id`, tyre events, picks and count lines carry the real person.
  - The user's permissions come from the operation table entry of the web operation the scanner call stands for, checked as for a web request: `purchase.order.receive` for accepting (not `stock.receive`, which is ADMINS only), `workshop.parts.pick`, `sales.order.update`, `tyre.set.move`, and the new bin-move and count permissions. Site membership is enforced.
  - `workshop.parts.pick` is back-office only today, so mechanics cannot issue parts from the scanner. That is deliberate; a workshop without a parts clerk needs a custom role (ADR-0034).
  - An unlinked or inactive user gets a type-3 error on writes. Reads are allowed only if the integration enables `anonymous_reads`; the default is off.
- **Audit and rate limiting.** A request log follows the ADR-0026 audit pattern: operation, installation, user link, site, outcome, status code and latency, and never the body.
- **IP allowlist.** Optional per integration, as defence in depth only: autoscan may run on premises behind a dynamic IP, so the two secrets stay the real control. It can only be built after `http-security.ts` stops trusting every proxy hop (`trust proxy` is `true` today, so the client controls `req.ip` through `X-Forwarded-For`). The fix is to trust exactly the Cloud Run front end (one hop).
- **Data processing.** With autoscan's cloud Service, AUTOSCAN GmbH processes customer names and licence plates (depot orders, customer orders). The settings page shows the data processing agreement (AVV) requirement in an `InfoHint`.

### 3. Site and warehouse resolution (amends ADR-0022 ruling 7 for this principal only)

- **Mapping.** autoscan's `RequestBase.StorageLocation` (its "Lager") maps through `ScannerInstallation` to a **site plus an optional `warehouse` root location** in that site. Dealers often run several stock areas in one branch (parts, tyres, accessories, bulk oil); each becomes one autoscan storage location mapped to the same site with a different warehouse root. Without a warehouse root the whole site is in scope.
- **Membership.** The linked user must hold an active `SiteMembership` on the site.
- **Context.** The adapter runs each request inside a new `runWithExplicitSite(siteId, fn)`. It must cover **both** site context services, `src/site/site-context.service.ts` (ledger, receipt) and `src/common/services/site-context.service.ts` (workshop picking), and must never change the user's stored `active_site_id`. Otherwise a scan would switch the same person's open web session to another site.
- **Ledger scope.** The ledger's default `authorizedSiteIds` is every site the user is a member of. Scanner calls pass `authorizedSiteIds: [siteId]` so a write cannot land in another member site.
- **Failure.** An empty or unknown code is a type-3 error. There is no session fallback.

### 4. Identifier mapping

| Contract field                                | Product value                                                                                                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Article.Number`, `ArticleNumber`             | `CatalogItem.sku`                                                                                                                                                                        |
| `Article.DescriptiveNumber`                   | `sku` with formatting, or `external_article_id`                                                                                                                                          |
| `Article.Codes[].Value`                       | `ean`, each `oem_numbers[]` entry, and `sku` (`QuantityPerUnit` 1)                                                                                                                       |
| `GetArticles.Barcode`                         | Exact match on `sku`, then `ean`, then OEM number, then the successor of a superseded number (`superseded_by_id`). Several matches are all returned; autoscan lets the user pick.        |
| `StorageCode`, `Storage.Code`                 | `StorageLocation.code` in the request's site and warehouse root. Parts modules accept stock-enabled types (`bin`, `staging_tote`); the tyre module accepts `customer_storage` and `bin`. |
| `*.Id` of containers, counts and depot orders | Our UUIDs                                                                                                                                                                                |
| `*.Number`                                    | Human document numbers: purchase, sales and workshop order numbers with the tenant's prefixes, stocktake `IV-YYYY-NNNN` (new), tyre set `TS-NNNNNN` (new)                                |
| Quantities                                    | `decimal`, rounded to the 3 decimals of `Decimal(10,3)`. Units come from `CatalogItem.unit`.                                                                                             |

New prefixes avoid the existing ones: `RE-` is the default invoice prefix and `INV-` reads as invoice.

### 5. Article and storage information (read)

- **`GetArticles`.** Returns `AvailableQuantity` and `ActualStorages[]` for the request's site and warehouse: one row per stock location, with `Quantity = on_hand` and `TransferableQuantity = on_hand − reserved`. `TargetStorageCodes` holds the default bin (section 6). `CustomerOrderReservations` is filled from open `PartsReservation`s and sales order picks (section 10): order number as `CustomerOrderNumber`, customer name.
- **`GetStorageInfo`.** Lists every article with on-hand stock in that location.

### 6. Bin-to-bin and location-to-location transfer

- **New `StockMoveService.moveWithinSite`.** One ledger posting group (`movement_group_id`) with `TRANSFER_OUT` on the source and `TRANSFER_IN` on the target.
  - Cost basis is the current moving average, so there is no valuation effect.
  - Stock rows are locked in sorted key order, the same order `pickParts` uses, so the scanner and the web app cannot deadlock.
  - It refuses to move reserved quantity (`quantity > on_hand − reserved` → `A2..`). Reserved stock (workshop reservations, sales picks) only leaves through its own flow.
  - Source and target must be stock-enabled locations in the same site.
  - The web inventory page gets the same action, "Umlagern", with a new permission `stock.move` (BACK_OFFICE).
- **"Location to location" means another warehouse in the same site.** `TransferArticle` with `ToStorageLocation` set to another autoscan storage location that maps to the **same site** is a plain `moveWithinSite`, because bin codes are unique per site. Without `ToStorageLocation` it is a bin move inside the current warehouse.
- **Another site is refused** (`A20103`, "Standortwechsel nur über Umlagerungsauftrag"). Creating a `REQUESTED` `StockTransfer` from a scan would be wrong: the part is physically moved at once, but a requested transfer neither reserves nor moves stock, needs an admin approval, and ships in one go. Branch supply is served later through the transfer's own steps (P6): autoscan's `BranchOrder` customer order type for **picking an approved transfer** at the source branch, and **receiving a shipped transfer** as an accepting container at the target branch. Cross-GmbH moves stay refused (type 2).
- **Default bin.** New `CatalogItemSiteDefaultLocation`: tenant, site, item and location, unique per (tenant, site, item).
  - `UpdateStorageForArticle` sets it.
  - `RemoveStorageAssignmentFromArticle` and `RemoveArticleFromStorage` clear it. Both are refused if the bin still holds stock of that item, because removing an assignment must never silently remove stock.
  - `TransferArticle.SetAsDefault = true` sets it to the target.

### 7. Article accepting (goods receipt) and storing (put-away)

**Accepting container = purchase order.**

- **Which orders appear.** Status `SENT` or `PARTIAL`, `site_id` = request site. Orders without a site are not shown.
- **Lines.** One per PO item: `TargetQuantity = quantity`, `ActualQuantity = quantity_received`, `HasTargetQuantity = true`. A scanned successor of a superseded ordered article resolves to the ordered line.
- **Container flags.** `EnableAddingOfNewArticles = false`: unordered articles and over-deliveries are not received in this ADR (today's receipt refuses over-receipt). `RequiresFinish = false`, because the PO status is already derived from quantities.
- **Notices.** Notices tell the user when a line is reserved for a workshop order, which goes straight to the job tote.
- **Where free stock lands: the article's default bin.** At most dealers receipt and put-away are one step: the parts clerk opens the delivery, scans each part and puts it on its shelf. `UpdateAcceptedArticleQuantity(ForLineItem)` therefore calls `PurchaseReceiptService.receiveItems` with the article's default bin in the request's site as `locationId`. Without a default bin it uses the warehouse's General Bin. Reserved lines keep today's routing to the job tote.
- **Prerequisite fix.** `resolveWarehouseAndGeneralBin` picks the tenant's default site and an arbitrary warehouse, so a purchase order received at another site books into the wrong site's General Bin. It must resolve the General Bin of the receipt's own site and warehouse first. This is a bug today, independent of the scanner.
- **Corrections.** A negative `QuantityDifference` (mis-scan) runs a new **receipt reversal**, not `receiveItems` (which only accepts positive quantities):
  - It is capped at the quantity this integration received on that line and at the available stock (`on_hand − reserved`) in the bin the receipt went to.
  - It posts a reversing `PURCHASE_RECEIPT` row at the original cost basis, lowers `quantity_received`, undoes the job-tote staging of a reserved line, and reopens a `COMPLETED` order to `PARTIAL` (guarded transition).
- **Repeated writes.** The contract has no request id, so a time-window dedupe would either swallow legitimate repeat scans (four identical oil filters scanned one after another with `QuantityDifference = 1` produce identical requests) or miss slow retries. Instead:
  - Writes on the same line are serialised with a transaction-scoped advisory lock, so a retry that arrives while the first request runs waits for it.
  - Every delta response returns absolute totals (`AcceptingRecords`, line `ActualQuantity`), so the user always sees the real total.
  - When the same installation, user, line and quantity arrive again within five seconds, the write is posted and `DisplayMessage` warns "Doppelt erfasst? Summe jetzt N". The user corrects with a negative scan if needed.
  - autoscan is asked for a stable request id header. If they add one, a `ScannerCommand` row keyed on it gives exact dedupe, like `StockTransferCommand`.
  - The same lock and totals apply to the other delta writes: `TransferArticle` and `PutArticleIntoStorage*`.
- **`FinishArticleAcceptingContainer`.** A no-op that succeeds. `GetArticleAcceptingContainerSummaries` maps `New` to POs with nothing received, `Edited` to `PARTIAL`, and `Finished` to `COMPLETED` in the last 7 days.

**Storing (put-away) is opt-in per site.**

- **Off by default.** With default-bin receipt there is nothing to put away, and the storing module stays off.
- **On.** A site that wants a receiving zone sets one **receiving bin** (`type = bin`, `is_system = true`, code `WE`) on its scanner mapping. It must be a `bin`: staging totes are excluded from availability and invoicing, so a part delivered at 7:00 could not be sold at the counter until someone put it away. Accepting then books free stock into that bin and creates a **`PutawayLine`** (tenant, site, purchase order item, catalog item, `quantity_received`, `quantity_stored`, status `OPEN` / `DONE`).
- **Container.** `GetArticleStoringContainers` groups the open lines per purchase order. `StoragesToPut` and `TargetStorageCodes` show the default bin.
- **`PutArticleIntoStorageForLineItem`** runs `moveWithinSite` from the receiving bin to `StorageCode` and increments `quantity_stored`. It may store less than received; storing more than is still open is refused, regardless of autoscan's `AllowActualQuantityToBeMoreThanTargetQuantity`. A receipt reversal is then capped at the line's not-yet-stored quantity.
- **`PutArticlesIntoStorages`.** The same operation for several lines in one transaction: all or nothing.
- **Recommended autoscan setting** for such sites: `StartArticleStoringAfterFinish = true`.

### 8. Inventory acquisition (stocktaking)

**New `InventoryCount`.**

- **Fields:** tenant, site, optional warehouse root, number `IV-YYYY-NNNN` (ADR-0009), description, scope (whole site or warehouse, location subtree, or an item list), `effective_date` (the stocktaking date, for example 31 December), `blind_count`, status, timestamps, `version`.
- **Status:** `DRAFT → OPEN → COUNTING → COMPLETED → POSTED`, or `CANCELLED` (ADR-0011 guarded transitions).
- **Creation and completion happen in the web app**, by back office. The scanner never creates or completes a count.

**New `InventoryCountLine` and `InventoryCountEntry`.**

- **Line:** count, item, location, `expected_qty_snapshot`, `added_on_scanner`, and the current `counted_qty`.
- **Entry:** one row per count or recount: line, quantity, `counted_at`, `counted_by_user_id`, `installation_id`, `ledger_seq_at_count`. Entries are never overwritten; the line shows the latest. Auditors get the full count sheet trail.
- **Contract mapping:**
  - `SupportsInit = true`: `InitInventoryAcquisition` moves `OPEN → COUNTING` (the first counter does this; later ones see `COUNTING`) and returns the lines.
  - `SupportsAddLineItem = true`: `AddInventoryAcquisitionLineItem` adds a line for an article found in a bin it is not booked in, with expected quantity 0.
  - `UpdateInventoryAcquisitionLineItem` writes an entry with the **absolute** count (≥ 0) and the ledger position at that moment.
  - `FinishInventoryAcquisition` closes **this counter's** session only (several teams count in parallel). It does not change the count's status and never posts stock.
- **Posting: always back-office review.** A user with `stock.adjust` (ADMINS) completes and then posts a count in the web app. Auto-posting on finish is rejected: count differences change inventory valuation, and the scanning parts staff do not hold `stock.adjust` anyway.
  - Posting writes one `ADJUSTMENT` row per differing line with reason `INVENTORY_COUNT` and `reference_id` = the count number. The difference is `counted − on_hand_at_count`, computed against the ledger position of the latest entry, so moves after the count are kept.
  - The posting is valued as of `effective_date`. If that date is inside a fiscally locked period, posting is refused with a message to unlock or move the date (`fiscal_lock`), never silently re-dated.
  - The review flags lines where posting would take on-hand below reserved quantity.
- **Blind counts.** With `blind_count` set, `TargetQuantity` is 0 on the scanner.
- **Later:** rolling cycle counts with a per-tenant tolerance for auto-approval in the web app. Never auto-posting on a scanner finish.

### 9. Tyre module (depot order = tyre set)

- **Scannable number.** New `TyreSet.number`, sequential per tenant (`TS-NNNNNN`). The existing tag (`TyreSetPrintTag`) prints it as a QR code behind `tyre_qr_scan_enabled`. Storage codes are `StorageLocation.code` of the tyre racks (`customer_storage` and `bin`, section 4).
- **`GetDepotOrders`.**
  - It returns sets whose `Filter` matches the number, label, licence plate, VIN or customer name.
  - `Customer`, `Vehicle`, `StorageCode`, `StorageChangeDate` and `Wheels` come from the set and its latest `TyreMeasurement`.
  - `StoredRelatedDepotOrder` is the vehicle's other set that is `IN_STORAGE`, for the swap flow.
  - `AllowRemoveFromStorage = status IN_STORAGE`.
- **`AssignStorageToDepotOrder`.** Status `NEW` or `ON_VEHICLE` → the existing **check-in**. Status `IN_STORAGE` → the existing **move**. Both write a `TyreSetEvent`.
  - If the target bin already holds another set, the call is refused (type 2) unless `Force` is set.
- **`RemoveDepotOrderFromStorage`.** The existing **check-out**: `ON_VEHICLE`, or `RETURNED` when there is no vehicle.
- **`RecordTireConditionsForDepotOrder`.**
  - Creates a `TyreMeasurement` with source `SCANNER` and four `TyreWheelReading`s (FL, FR, RL, RR). `ProfileDepth` is the middle tread value.
  - `Damages[]` and `AdditionalDamageNotes` go into `evaluation` and the notes.
  - It also writes an `INSPECTED` event.
  - A repeated identical reading (same content hash since the set's last `TyreSetEvent`) returns success without a second measurement. A check-out and check-in in between makes it a new reading.
- **`RecordWheelSetSpecificationForDepotOrder`.** Updates `brand`, `model`, `dimension` (`Width/WidthHeightRatio RDiameter LoadCapacitySpeedIndex`), `rim_type` and `dot_codes` on the set, and per-wheel DOT on a new measurement.
  - `parseTyreDot` validates DOT codes. An invalid DOT is a type-1 error.
- **Value lists.** `TireManufacturerValues`, `RimTypeValues` and the other value lists come from tenant tyre settings. Phase 1 returns static lists.
- **Thresholds.** autoscan configures its own profile-depth and DOT-age thresholds. The setup guide must tell admins to keep them equal to our tyre report settings.

### 10. Customer orders (sales orders and workshop orders)

autoscan's Customer Order module is one flow for any document that issues parts: find the order, open it, scan articles against its lines, finish. `GetCustomerOrderSummaries.Type` carries the task types configured in autoscan (`TasksConfiguration.CustomerOrderTaskTypes`). We serve two of them and set the same names on the summaries:

| autoscan `Type`  | Product document                                                        | Order number          |
| ---------------- | ----------------------------------------------------------------------- | --------------------- |
| `PartSalesOrder` | `SalesOrder` in status `CONFIRMED` or `IN_PROGRESS` at the request site | sales order number    |
| `ServiceOrder`   | `WorkshopOrder` in status `INTAKE` or `IN_PROGRESS` at the request site | workshop order number |

`BranchOrder` follows in P6 (section 6). With no `Type`, summaries return both types. `GetCustomerOrder` and `InitCustomerOrder` resolve `Id` first. A `Number` is looked up in both tables; prefixes are configurable per tenant, so a number found in both is a type-1 error asking the user to scan the order's QR code (which carries the `Id`). Sales orders without a site are not shown.

**Shared rules for both types.**

- **Issuing never sells or consumes.** Stock leaves the books exactly where it does today: at invoicing for sales orders and at consumption for workshop orders. Valuation timing does not change.
- **`UpdateCustomerOrderLineItem.ActualQuantity` is absolute** (the issued total). We post the difference to the stored issued quantity, computed under a row lock on the order line and with stock rows locked in sorted order (section 6). That makes plain retries safe. A delayed stale request could still roll a newer total back; the response always returns the stored total, so the user sees it.
- **Source bin.** The request has no storage code, so the DMS chooses, in this order: the line's reserved location, the item's default bin (section 6), then other bins in the site and warehouse by available quantity, then code. `StoragesToPickFrom` lists them. Stock reserved for another order is never taken.
- **`TargetQuantity` is read-only from the scanner.** A request whose `TargetQuantity` differs from ours is a type-2 error. Ordered quantities change prices and stay in the web app.
- **Over-issue** (`ActualQuantity > TargetQuantity`) is refused (type 2).
- **`DeliverAllCustomerOrderLineItems`** issues every open line to its target in one transaction: all or nothing.
- **`FinishCustomerOrder`** never invoices or consumes. It closes the scanner session and returns `Notices` for lines still short. `AttributeFields` are not used.
- **Labour lines** (`CustomerOrderLaborLineItems`) are not sent; the contract marks them for future use.
- **Permissions.** Issuing needs the linked user's `workshop.parts.pick` (workshop) or `sales.order.update` (sales) permission.
- **Both channels stay.** Workshop parts can be issued from the scanner and from the web pick drawer; bulk oil, small parts and corrections happen at the desk. Both go through the same service and locks.

**Sales order (`PartSalesOrder`): picking reserves stock on a pick location.**

- **Pick location.** Each site gets a system **pick location** (`type = bin`, `is_system = true`, code `KOM`, "Kommissionierplatz"), the shelf or counter where picked orders wait. Picking moves the part there with `moveWithinSite` and reserves it, so the books match where the part physically is. Leaving picked stock on its shelf would make every count of that shelf report a false shortage. A staging tote is not used, because totes are excluded from availability and invoicing.
- **New `SalesOrderItemPick`.** Sales order item, catalog item, source location, pick location, quantity, `released_quantity`, `invoiced_quantity`, user, timestamps. Picking raises `InventoryStock.quantity_reserved` on the pick location by the same quantity.
- **Reservation invariant.** `AtpService.reconcileStock` defines reserved quantity as the sum of open `ON_HAND` `PartsReservation`s. It is extended to "open workshop reservations plus open sales picks", otherwise reconciliation reports a false invariant break.
- **Lines.** Only items with a `catalog_item_id`; free-text lines are not sent. `ActualQuantity` = picked − released.
- **Status.** `InitCustomerOrder` moves `CONFIRMED → IN_PROGRESS` (guarded). `FinishCustomerOrder` moves `IN_PROGRESS → COMPLETED` when every line is fully picked; otherwise the order stays `IN_PROGRESS`.
- **Invoicing change.** For each sales order line, `invoice-inventory.helpers.ts` first consumes that line's open picks: `SALE_ISSUE` from the pick location and release of the reservation. Today's allocation skips reserved stock, so without this step the order's own picks would block its own invoice. The rest of the line falls back to today's allocation. The invoice stays the one `SALE_ISSUE` posting.
- **Release.** Picked stock goes back to its source bin (reservation released, `moveWithinSite` back) when:
  - the user runs "Kommissionierung zurücksetzen" on the order or a line in the web app;
  - a web edit lowers a line below its picked quantity (the excess is released);
  - a partial invoice leaves picks the invoice did not need on a line that is then closed;
  - the order is deleted. Only `DRAFT` orders can be deleted today, and `SalesOrderStatus` has no cancelled state, so a confirmed order that will never be invoiced must be released by hand. A cancel transition is a separate ticket.
- **`AddCustomerOrderArticleLineItem`** adds a line at the catalog retail price with target 0, only while the order is `CONFIRMED` or `IN_PROGRESS`. `RequiresArticleAddingConfirmation = true`, so the scanner asks the user first.

**Workshop order (`ServiceOrder`).**

- **Jobs.** Each `WorkshopTask` is a `CustomerOrderJob`: `Number` = task id, `DescriptiveNumber` = sequence, `Name` = title. Each part line carries its job.
- **Lines.** Part line items with a `PartsReservation`. `TargetQuantity` = reservation quantity. `ActualQuantity` = staged + consumed − returned.
- **Issuing calls the existing `WorkshopPickPartsService.pickParts`** with the order's `staging_location_id`. When the order has none, the integration's default workshop tote for the site is used and set on the order, as the pick drawer does. The absolute-to-delta conversion reads the issued quantity under the same locks `pickParts` takes, so a drawer pick in between cannot be issued twice.
- **Not yet available.** Lines whose reservation is `OPEN` or `ORDERED` (parts on order) come with a `Warning` notice and cannot be issued. Parts received against an allocated purchase order are already in the tote (section 7) and show as issued.
- **`AddCustomerOrderArticleLineItem`** is refused (type 2, "Teile im Werkstattauftrag hinzufügen"). Adding parts to a workshop order needs a job and may need an estimate approval, which the request cannot carry.
- **Reverse.** Lowering `ActualQuantity` uses the existing return path of the pick (`quantity_returned`).

**Not in this ADR.** Starting a counter sale on the scanner (`GetCustomer`, `CreateCustomerOrder`) needs a scannable customer number, which `Customer` does not have. It can follow once customers get numbers.

### 11. Configuration UI and docs

- **Settings → Integrations → Scanner (autoscan).**
  - Enable the integration and its modules.
  - Generate or rotate the access key and `AuthenticationToken`, shown once.
  - Register installations and map their storage locations to a site and optional warehouse, with an optional receiving bin per mapping.
  - Link autoscan users to staff, and view the request log.
  - Setup and legal hints (data processing agreement, section 2) go into `InfoHint`, as `agents.md` requires.
- **Inventory → Inventuren.** Create, open, follow progress per counter, review differences with the count trail, complete, post and cancel counts.
- **Inventory list.** New "Umlagern" action; default bin column.
- **Sales order.** Picked quantity per line and "Kommissionierung zurücksetzen".
- **`docs-site`.** New page `integrations/autoscan.mdx` with the endpoint URL, the auth pair, the recommended `Settings-dmsendpoints.JSON` values and the per-module flags.

### 12. Testing

- **Contract tests.** Request and response fixtures generated from the published WSDL examples (`GetHealth`, `GetArticles` and others) and stored under `test/fixtures/autoscan/`. A CI test parses our responses against the WSDL types and checks that every field the docs mark mandatory is present.
- **E2E per module.** Each module gets an e2e spec against Postgres: auth matrix (secrets, installation, user link), site and warehouse mapping, permission denial, and the business-error codes.
- **Concurrency.** Parallel identical accepting scans both post. A scanner issue and a web pick on the same workshop line never double-issue. A scanner bin move and a web pick do not deadlock.
- **Ledger tests.** Bin moves and receipt reversals keep the ledger invariant (`verifyLedgerIntegrity`). Count posting writes the expected deltas when stock moves during a count. Sales picks keep `reconcileStock` green through pick, partial invoice and release.

### 13. Delivery plan

Each phase ships on its own, behind the integration's module flags.

| Phase                  | Content                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **P0 Prerequisites**   | Receipt General Bin resolved per receipt site (bug fix); `trust proxy` limited to one hop; API `--min-instances 1`.                                                                                                                                                                                                            |
| **P1 Foundation**      | `ScannerIntegration`, `ScannerInstallation`, `ScannerUserLink`, request log, guard, SOAP adapter, error mapping, `GetHealth`, explicit site context for both site services, settings UI. Article and storage info. Bin-to-bin and warehouse-to-warehouse `TransferArticle`, default bin operations, "Umlagern" in the web app. |
| **P2 Accepting**       | Accepting operations with default-bin receipt, receipt reversal, write serialisation and duplicate warning. Opt-in receiving bin with put-away.                                                                                                                                                                                |
| **P3 Inventory**       | `InventoryCount` with entries, web UI, scanner operations, review and posting with effective date.                                                                                                                                                                                                                             |
| **P4 Tyre depot**      | Tyre set number and QR tag, depot order operations, measurements from the scanner.                                                                                                                                                                                                                                             |
| **P5 Customer orders** | Workshop orders first (`ServiceOrder`), then sales orders (`PartSalesOrder`) with pick location, `SalesOrderItemPick`, reservation invariant, invoice change and release.                                                                                                                                                      |
| **P6 Branch supply**   | `BranchOrder` picking of approved transfers and receiving of shipped transfers; unordered articles and over-deliveries in accepting; printing, if wanted.                                                                                                                                                                      |

## Consequences

- **Positive.**
  - The scanner reuses the ledger, receipt, picking and tyre services, so stock, valuation and audit stay single-sourced.
  - Every scan is attributed to a real person.
  - Same-site bin moves, stocktaking and sales order picking become available in the web app too.
  - Two existing defects are fixed on the way: receipts at a non-default site, and spoofable client IPs.
- **Negative.**
  - SOAP/XML is a new surface: parser hardening and contract tests are mandatory.
  - A second inbound principal type exists alongside sessions and API keys, so the guard ordering in `app.module.ts` must stay correct.
  - Sales order invoicing changes: picks are consumed first. This is fiscally sensitive code and needs its own review.
  - One always-on API instance costs money.
- **Risks.**
  - Delta writes without a request id can double-post on a client retry. Serialisation, totals in every response and the duplicate warning make it visible and correctable, not impossible. Exact dedupe needs autoscan's cooperation.
  - Contract drift: autoscan's changelog is long. We pin the contract version we test against and watch the changelog.

## Review resolutions

Discussed on 2026-12-05 (architecture review of the first draft). The product owner can override any of them.

1. **Location to location** means another warehouse or stock area in the same site: a plain bin move (section 6). Moves to another site are refused on the scanner; branch supply comes in P6 through the transfer's own pick and receive steps.
2. **Count posting** is always back-office review, with an effective date, a recount trail and per-counter finish (section 8). No auto-posting on scanner finish.
3. **Receiving** books to the article's default bin. A receiving bin with put-away is opt-in per site and is a sellable `bin` (section 7).
4. **Hosting** does not change the design. The secrets are the control, installations are bound to their storage locations, and an IP allowlist is optional after the proxy fix (section 2).
5. **Write retries**: no time-window dedupe. Writes are serialised, responses carry totals, likely duplicates are flagged, and cold starts are removed (sections 1 and 7).
6. **Customer order types**: `ServiceOrder` first, then `PartSalesOrder` with a pick location instead of a tote (section 10). Workshop parts can be issued from both the scanner and the web pick drawer.

## Questions for autoscan (support@autoscan.app)

1. Does the autoscan Service retry a write after a timeout, and after how long?
2. Can it send a stable per-request id (for example a header) that we can use for exact deduplication?
3. Will dealers use the autoscan cloud Service or an on-premises one, and from which IP ranges does the cloud Service call?
