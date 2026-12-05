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

**Proposed — 2026-12-05.** Fit review and target design. This ADR changes no product code; section 13 splits the work into tickets.

**Amends (only when accepted):**

- [ADR-0022](2026-08-31-site-operational-scope.md) ruling 7: a scanner request runs in a site chosen by server-side configuration, not by the session's active site (section 3).
- [Tyre storage spec](../02-Feature-Specs/Workshop/tyre-storage.md): "barcode scanning" leaves the non-goals (section 9).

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

| autoscan concept                                                     | Product today                                                                                                                                                            | Fit                                                                     |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Article (`Number`, `Codes[]`)                                        | `CatalogItem` (`sku`, `ean`, `oem_numbers`)                                                                                                                              | Good. `Number` = `sku`; `Codes` = `ean` plus `oem_numbers`.             |
| Storage (`Code`)                                                     | `StorageLocation` (`code`, unique per tenant and site), types `bin` / `staging_tote` hold stock                                                                          | Good.                                                                   |
| `RequestBase.StorageLocation` (the "Lager")                          | `Site` (`code`, unique per tenant)                                                                                                                                       | Good. One autoscan storage location maps to one site.                   |
| Stock per storage, transferable quantity                             | `InventoryStock.quantity_on_hand − quantity_reserved`                                                                                                                    | Good.                                                                   |
| Transfer bin → bin                                                   | **Missing.** Only cross-site `StockTransfer` (ADR-0022) and workshop picking write `TRANSFER_*` rows.                                                                    | New same-site bin move (section 6).                                     |
| Default storage of an article (`TargetStorageCodes`, `SetAsDefault`) | **Missing.**                                                                                                                                                             | New per-site default bin (section 6).                                   |
| Accepting container                                                  | `PurchaseOrder` with `SENT` / `PARTIAL` status and `PurchaseReceiptService.receiveItems`                                                                                 | Good. Receipt already routes reserved lines into job totes.             |
| Storing container (received, not yet put away)                       | **Missing.** Receipts land directly in the "General Bin".                                                                                                                | New receiving bin and put-away lines (section 7).                       |
| Inventory acquisition                                                | **Missing.** Only manual `ADJUSTMENT` rows with reason `INVENTORY_COUNT`.                                                                                                | New count sessions (section 8).                                         |
| Depot order (tyre hotel)                                             | `TyreSet`, `TyreSetEvent`, `TyreMeasurement` / `TyreWheelReading`. The `tyre_qr_scan_enabled` flag (AUT-1132) exists but nothing uses it.                                | Good. It needs a scannable number (section 9).                          |
| Customer order: parts sale                                           | `SalesOrder` / `SalesOrderItem`. Stock leaves only at invoicing (`SALE_ISSUE` in `invoice-inventory.helpers.ts`), taken from whichever bins have stock.                  | Partly. Lines have no issued quantity and no staging tote (section 10). |
| Customer order: workshop order                                       | `WorkshopOrder` → `WorkshopTask` (job) → `WorkshopTaskLineItem` with `PartsReservation`. `WorkshopPickPartsService.pickParts` moves parts into the order's staging tote. | Good. The scanner issue is the existing pick (section 10).              |
| Caller identity                                                      | Firebase session (a user) or tenant API key (read-only, or human-gated writes under ADR-0042)                                                                            | **Neither fits** (section 2).                                           |
| Site of a request                                                    | Session `User.active_site_id` only (ADR-0022 ruling 7)                                                                                                                   | **Conflict** (section 3).                                               |

## Decision

### 1. One inbound SOAP endpoint, as an adapter over existing services

- **Endpoint.** `POST /api/integrations/autoscan/soap`, which is the URL configured in autoscan. It is `@Public()` for the session guard and has its own guard (section 2). The operation is dispatched from the body's first child element; `SOAPAction` is cross-checked. The endpoint does not serve a WSDL: autoscan uses its own copy.
- **XML handling.** A pinned `fast-xml-parser` (already in the lockfile transitively; it becomes a direct dependency) with entity expansion and DTDs off, plus a body-size cap. Responses come from typed serializers per operation. We do not use a generic SOAP framework: we need one binding, and its dynamic WSDL handling is attack surface we do not want.
- **Business errors.** A domain error maps to HTTP 200 with `StatusCode` `A<T><CC><II>`. Our DMS letter is `A`, which is unreserved.
  - `T`: `1` for a malformed or contract-invalid request; `2` for a business conflict (422/409 domain errors, insufficient stock, wrong status); `3` when the integration is disabled or the site is not mapped; `4` when an article, storage, container, count or depot order is not found.
  - `CC`: one context per module: `01` article, `02` storage, `03` accepting, `04` storing, `05` inventory, `06` depot order, `09` auth/config.
  - `Message` is technical and in English. `DisplayMessage` is localized (de/en, from the mapped user's locale) through `locales/*/integrations.json`.
- **Auth failures and unexpected exceptions.** A failed authentication is HTTP 401 with no body detail. An unexpected exception is a SOAP fault with a trace id; stack traces never leak.
- **No business logic in the adapter.** The adapter maps contract ↔ domain and calls domain services: the ledger, purchase receipt, the new bin-move, put-away and count services, and tyre storage. The same services back the web UI, so the scanner and the browser cannot drift.

### 2. Principal: a scanner integration acting for a linked staff user

The scanner is not an ADR-0026 API key. Its writes must not go through ADR-0042's human-gated propose pipeline: a person is standing at the shelf with the scanner, and every scan must post now. Instead:

- **`ScannerIntegration`.** At most one per tenant per provider (`provider = AUTOSCAN`). It holds:
  - the Basic username and a scrypt hash of the access key (same pepper scheme as ADR-0026);
  - a hash of the `AuthenticationToken`;
  - `enabled_modules[]`;
  - `revoked_at` / `rotated_at` and a request budget.
  - Both secrets are compared in constant time. A request must pass **both** checks, and the tenant comes only from the matched integration.
- **`ScannerUserLink`.** Maps autoscan `UserId` to a tenant `User`.
  - Every write runs **as that user**. The ledger's `created_by_user_id`, tyre events and count lines carry the real person.
  - The user's permissions come from the operation table (for example `stock.receive`, `stock.adjust`, `tyre.set.move`), checked as for a web request, and their site membership is enforced.
  - An unlinked or inactive user gets a type-3 error on writes. Reads are allowed only if the integration enables `anonymous_reads`; the default is off.
- **Audit and rate limiting.** A request log follows the ADR-0026 audit pattern: operation, user link, site, outcome, status code and latency, and never the body.

### 3. Site resolution (amends ADR-0022 ruling 7 for this principal only)

- **Mapping.** `RequestBase.StorageLocation` must equal the `code` of an active `Site` listed in `ScannerIntegration.site_codes[]`.
- **Membership.** The linked user must hold an active `SiteMembership` on it.
- **Context.** The adapter then sets the site through a new `SiteContextService.runWithExplicitSite(siteId, fn)`. It follows the existing `authorizedSiteIds` precedent: the site is validated by the server, never taken from the request on trust.
- **Failure.** An empty or unknown code is a type-3 error. No session fallback exists.

### 4. Identifier mapping

| Contract field                                | Product value                                                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `Article.Number`, `ArticleNumber`             | `CatalogItem.sku`                                                                                                 |
| `Article.DescriptiveNumber`                   | `sku` with formatting, or `external_article_id`                                                                   |
| `Article.Codes[].Value`                       | `ean`, each `oem_numbers[]` entry, and `sku` (`QuantityPerUnit` 1)                                                |
| `GetArticles.Barcode`                         | Exact match on `sku`, then `ean`, then OEM number. Several matches are all returned; autoscan lets the user pick. |
| `StorageCode`, `Storage.Code`                 | `StorageLocation.code` (stock-enabled types) in the request's site                                                |
| `*.Id` of containers, counts and depot orders | Our UUIDs                                                                                                         |
| `*.Number`                                    | Human document numbers: `PO-YYYY-NNNN`, `INV-YYYY-NNNN` (new), tyre set number (new)                              |
| Quantities                                    | `decimal`, rounded to the 3 decimals of `Decimal(10,3)`. Units come from `CatalogItem.unit`.                      |

### 5. Article and storage information (read)

- **`GetArticles`.** Returns `AvailableQuantity` and `ActualStorages[]` for the request site: one row per stock location, with `Quantity = on_hand` and `TransferableQuantity = on_hand − reserved`. `TargetStorageCodes` holds the default bin (section 6). `CustomerOrderReservations` is filled from open `PartsReservation`s: workshop order number as `CustomerOrderNumber`, customer name.
- **`GetStorageInfo`.** Lists every article with on-hand stock in that location.

### 6. Bin-to-bin and location-to-location transfer

- **New `StockMoveService.moveWithinSite`.** One ledger posting group (`movement_group_id`) with `TRANSFER_OUT` on the source and `TRANSFER_IN` on the target.
  - Cost basis is the current moving average, so there is no valuation effect.
  - Stock is locked in sorted key order.
  - It refuses to move reserved quantity (`quantity > on_hand − reserved` → `A2..`).
  - Source and target must be stock-enabled locations in the same site.
  - The web inventory page gets the same action, "Umlagern".
- **`TransferArticle` without `ToStorageLocation`, or with the request's own site code** → bin to bin in the site.
- **`ToStorageLocation` set to another site** ("location to location"):
  - **Phase 1 refuses it** (`A20103`, "Standortwechsel nur über Umlagerungsauftrag").
  - **Target:** create an ADR-0022 `StockTransfer` in `REQUESTED` status with one line (source bin, target bin when that site has the bin). It runs the normal approve, ship and receive flow, so the cross-site approval and the in-transit ledger stay intact.
  - The scanner gets success plus `DisplayMessage` "Umlagerungsauftrag ST-… angelegt". Its stock view shows the quantity as still at the source until the transfer ships.
  - Cross-GmbH moves stay refused (type 2).
- **Default bin.** New `CatalogItemSiteDefaultLocation`: tenant, site, item and location, unique per (tenant, site, item).
  - `UpdateStorageForArticle` sets it.
  - `RemoveStorageAssignmentFromArticle` and `RemoveArticleFromStorage` clear it. Both are refused if the bin still holds stock of that item, because removing an assignment must never silently remove stock.
  - `TransferArticle.SetAsDefault = true` sets it to the target.

### 7. Article accepting (goods receipt) and storing (put-away)

**Accepting container = purchase order.**

- **Which orders appear.** Status `SENT` or `PARTIAL`, `site_id` = request site.
- **Lines.** One per PO item: `TargetQuantity = quantity`, `ActualQuantity = quantity_received`, `HasTargetQuantity = true`.
- **Container flags.** `EnableAddingOfNewArticles = false`, because unordered articles are not received in phase 1. `RequiresFinish = false`, because the PO status is already derived from quantities.
- **Notices.** Notices tell the user when a line is reserved for a workshop order, which goes straight to the job tote.
- **`UpdateAcceptedArticleQuantity(ForLineItem)`** calls `PurchaseReceiptService.receiveItems` with `QuantityDifference`.
  - Reserved lines keep today's routing to the job tote.
  - Free stock lands in a new **system receiving bin** per site (`type = staging_tote`, `is_system = true`, code `WE`), not in the General Bin. The receiving bin is only used while the tenant has the integration's `article_storing` module on; otherwise behaviour is unchanged.
  - A negative difference (a mis-scan correction) reverses the receipt. It is allowed only up to the quantity this integration received on that line that has not been put away yet.
- **Idempotency.** The contract has no idempotency key, and a delta must never post twice. Each write stores a receipt row with `InstallationId`, operation, line, signed quantity and a request hash, and rejects an identical request within 10 seconds as a duplicate: it returns the stored response. **Open question:** confirm with autoscan whether its Service retries writes (open question 5).
- **`FinishArticleAcceptingContainer`.** A no-op that succeeds. `GetArticleAcceptingContainerSummaries` maps `New` to POs with nothing received, `Edited` to `PARTIAL`, and `Finished` to `COMPLETED` in the last 7 days.

**Storing container = open put-away work.**

- **New `PutawayLine`.** Fields: tenant, site, purchase order item, catalog item, receiving location, `quantity_received`, `quantity_stored`, status `OPEN` / `DONE`.
- **Container.** `GetArticleStoringContainers` groups the open lines per purchase order. `StoragesToPut` and `TargetStorageCodes` show the default bin.
- **`PutArticleIntoStorageForLineItem`** runs `moveWithinSite` from the receiving bin to `StorageCode`, then increments `quantity_stored`.
  - It may store less than received.
  - Storing more than is still on the line is refused, regardless of autoscan's `AllowActualQuantityToBeMoreThanTargetQuantity`.
- **`PutArticlesIntoStorages`.** The same operation for several lines in one transaction: all or nothing.
- **Recommended autoscan setting:** `StartArticleStoringAfterFinish = true`.

### 8. Inventory acquisition (stocktaking)

**New `InventoryCount`.**

- **Fields:** tenant, site, number `INV-YYYY-NNNN` (ADR-0009), description, scope (whole site, location subtree, or an item list), status, `counted_by`, timestamps, `version`.
- **Status:** `DRAFT → OPEN → COUNTING → COMPLETED → POSTED`, or `CANCELLED` (ADR-0011 guarded transitions).
- **Creation.** It is created and opened in the web app by back office. The scanner never creates one.

**New `InventoryCountLine`.**

- **Fields:** count, item, location, `expected_qty_snapshot`, `counted_qty`, `counted_at`, `counted_by_user_id`, `ledger_seq_at_count`, `added_on_scanner`.
- **Contract mapping:**
  - `SupportsInit = true`: `InitInventoryAcquisition` moves `OPEN → COUNTING` and returns the lines.
  - `SupportsAddLineItem = true`: `AddInventoryAcquisitionLineItem` adds a line for an article found in a bin it is not booked in, with expected quantity 0.
  - `UpdateInventoryAcquisitionLineItem` sets the **absolute** count (≥ 0) and records the ledger position at that moment. A recount overwrites it.
  - `FinishInventoryAcquisition` moves `COUNTING → COMPLETED`. **It does not post stock.**
- **Posting.** A user with `stock.adjust` (ADMINS) posts a completed count in the web app. That writes one `ADJUSTMENT` row per differing line with reason `INVENTORY_COUNT` and `reference_id` = the count number. The difference is `counted − on_hand_at_count`. Moves after the count are kept, because the delta is computed against the ledger position recorded at counting time, not against today's stock.
- **Why posting is manual.** Count differences change inventory valuation, and the scanner user may lack `stock.adjust`.
- **Blind counts.** The web app decides whether to send the expected quantity to the scanner: `TargetQuantity` is the expected quantity, or 0 when `blind_count` is set.

### 9. Tyre module (depot order = tyre set)

- **Scannable number.** New `TyreSet.number`, sequential per tenant (`RE-NNNNNN`). The existing tag (`TyreSetPrintTag`) prints it as a QR code behind `tyre_qr_scan_enabled`. Storage codes are `StorageLocation.code` of the tyre racks (`customer_storage` and `bin`).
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
- **`RecordWheelSetSpecificationForDepotOrder`.** Updates `brand`, `model`, `dimension` (`Width/WidthHeightRatio RDiameter LoadCapacitySpeedIndex`), `rim_type` and `dot_codes` on the set, and per-wheel DOT on a new measurement.
  - `parseTyreDot` validates DOT codes. An invalid DOT is a type-1 error.
- **Value lists.** `TireManufacturerValues`, `RimTypeValues` and the other value lists come from tenant tyre settings. Phase 1 returns static lists.
- **Thresholds.** autoscan configures its own profile-depth and DOT-age thresholds. The setup guide must tell admins to keep them equal to our tyre report settings.

### 10. Customer orders (sales orders and workshop orders)

autoscan's Customer Order module is one flow for any document that issues parts: find the order, open it, scan articles against its lines, finish. `GetCustomerOrderSummaries.Type` carries the task types configured in autoscan (`TasksConfiguration.CustomerOrderTaskTypes`). We serve two of them and set the same names on the summaries:

| autoscan `Type`  | Product document                                                        | Order number          |
| ---------------- | ----------------------------------------------------------------------- | --------------------- |
| `PartSalesOrder` | `SalesOrder` in status `CONFIRMED` or `IN_PROGRESS` at the request site | `SO-…`                |
| `ServiceOrder`   | `WorkshopOrder` in status `INTAKE` or `IN_PROGRESS` at the request site | workshop order number |

`BranchOrder` is not served (branch supply is the ADR-0022 `StockTransfer`). With no `Type`, summaries return both types. `GetCustomerOrder` and `InitCustomerOrder` resolve `Number` or `Id` against both tables; a number that exists in both is a type-1 error, which cannot happen while the prefixes differ.

**Shared rules for both types.**

- **Issuing means staging, not selling.** A scan moves stock from a bin into the order's **staging tote** (`TRANSFER_OUT` / `TRANSFER_IN`, one `movement_group_id`). Stock leaves the books exactly where it does today: at invoicing for sales orders and at consumption for workshop orders. Valuation timing stays unchanged; only the bin the invoice takes stock from changes (see below).
- **`UpdateCustomerOrderLineItem.ActualQuantity` is absolute** (the issued total). We post the difference to the stored issued quantity. That makes retries safe, unlike the receipt deltas in section 7. A lower value returns the difference from the tote to the bin it came from (or the default bin).
- **Source bin.** The request has no storage code, so the DMS chooses: the bins listed in `StoragesToPickFrom` in this order: the line's reserved location, then the item's default bin (section 6), then other bins in the site by available quantity, then code. Stock that is reserved for another order is never taken.
- **`TargetQuantity` is read-only from the scanner.** A request whose `TargetQuantity` differs from ours is a type-2 error. Changing ordered quantities changes prices and stays in the web app.
- **Over-issue** (`ActualQuantity > TargetQuantity`) is refused (type 2).
- **`DeliverAllCustomerOrderLineItems`** issues every open line to its target in one transaction: all or nothing.
- **`FinishCustomerOrder`** never invoices or consumes. It closes the scanner session and returns `Notices` for lines still short. `AttributeFields` are not used.
- **Labour lines** (`CustomerOrderLaborLineItems`) are not sent; the contract marks them for future use.
- **Permissions.** Issuing needs the linked user's `workshop.parts.pick` (workshop) or `sales.order.update` (sales) permission.

**Sales order (`PartSalesOrder`).**

- **New fields.** `SalesOrder.staging_location_id` (a `staging_tote`, created on first scan as a system tote `SO-…`) and `SalesOrderItem.quantity_issued` (`Decimal(10,3)`, default 0).
- **Lines.** Only items with a `catalog_item_id`. Free-text lines are not sent.
- **`InitCustomerOrder`** moves `CONFIRMED → IN_PROGRESS` (guarded). `FinishCustomerOrder` moves `IN_PROGRESS → COMPLETED` when every line is fully issued; otherwise the order stays `IN_PROGRESS`.
- **Invoicing change.** `invoice-inventory.helpers.ts` takes the issued quantity from the order's tote first, then other bins as today. The invoice is still the one `SALE_ISSUE` posting. An order cancelled after issuing returns tote stock to its source bins.
- **`AddCustomerOrderArticleLineItem`** adds a line at the catalog retail price with target 0, only while the order is `CONFIRMED` or `IN_PROGRESS`. `RequiresArticleAddingConfirmation = true`, so the scanner asks the user first.

**Workshop order (`ServiceOrder`).**

- **Jobs.** Each `WorkshopTask` is a `CustomerOrderJob`: `Number` = task id, `DescriptiveNumber` = sequence, `Name` = title. Each part line carries its job.
- **Lines.** Part line items with a `PartsReservation`. `TargetQuantity` = reservation quantity. `ActualQuantity` = staged + consumed − returned.
- **Issuing calls the existing `WorkshopPickPartsService.pickParts`** with the order's `staging_location_id`. When the order has none, the integration's default workshop tote for the site is used and set on the order, as the pick drawer does.
- **Not yet available.** Lines whose reservation is `OPEN` or `ORDERED` (parts on order) come with a `Warning` notice and cannot be issued. Parts received against an allocated purchase order are already in the tote (section 7) and show as issued.
- **`AddCustomerOrderArticleLineItem`** is refused (type 2, "Teile im Werkstattauftrag hinzufügen"). Adding parts to a workshop order needs a job and may need an estimate approval, which the request cannot carry.
- **Reverse.** Lowering `ActualQuantity` uses the existing return path of the pick (`quantity_returned`).

**Not in this ADR.** Starting a counter sale on the scanner (`GetCustomer`, `CreateCustomerOrder`) needs a scannable customer number, which `Customer` does not have. It can follow once customers get numbers.

### 11. Configuration UI and docs

- **Settings → Integrations → Scanner (autoscan).**
  - Enable the integration and its modules.
  - Generate or rotate the access key and `AuthenticationToken`, shown once.
  - Map site codes, link autoscan users to staff, and view the request log.
  - Setup and legal hints (data processing by a third party) go into `InfoHint`, as `agents.md` requires.
- **Inventory → Inventuren.** Create, open, follow progress, review differences, post and cancel counts.
- **Inventory list.** New "Umlagern" action; default bin column.
- **`docs-site`.** New page `integrations/autoscan.mdx` with the endpoint URL, the auth pair, the recommended `Settings-dmsendpoints.JSON` values and the per-module flags.

### 12. Testing

- **Contract tests.** Request and response fixtures generated from the published WSDL examples (`GetHealth`, `GetArticles` and others) and stored under `test/fixtures/autoscan/`. A CI test parses our responses against the WSDL types and checks that every field the docs mark mandatory is present.
- **E2E per module.** Each module gets an e2e spec against Postgres: auth matrix, site mapping, permission denial, and the business-error codes.
- **Ledger tests.** Bin moves keep the ledger invariant (`verifyLedgerIntegrity`). Count posting writes the expected deltas when stock moves during a count.

### 13. Delivery plan

Each phase ships on its own, behind the integration's module flags.

| Phase                        | Content                                                                                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P1 Foundation**            | `ScannerIntegration`, `ScannerUserLink`, request log, guard, SOAP adapter, error mapping, `GetHealth`, explicit site context, settings UI. Article and storage info (`GetArticles`, `GetStorageInfo`). Bin-to-bin `TransferArticle`, default bin operations, and "Umlagern" in the web app. |
| **P2 Accepting and storing** | Receiving bin, `PutawayLine`, accepting and storing operations, receipt dedupe.                                                                                                                                                                                                             |
| **P3 Inventory**             | `InventoryCount` model, web UI, scanner operations, posting.                                                                                                                                                                                                                                |
| **P4 Tyre depot**            | Tyre set number and QR tag, depot order operations, measurements from the scanner.                                                                                                                                                                                                          |
| **P5 Customer orders**       | Sales order tote and issued quantity, invoice change, customer order operations for sales and workshop orders.                                                                                                                                                                              |
| **P6**                       | Cross-site `TransferArticle` → `StockTransfer`; adding unordered articles in accepting; printing, if wanted.                                                                                                                                                                                |

## Consequences

- **Positive.**
  - The scanner reuses the ledger, receipt and tyre services, so stock, valuation and audit stay single-sourced.
  - Every scan is attributed to a real person.
  - Same-site bin moves and stocktaking become available in the web app too.
- **Negative.**
  - SOAP/XML is a new surface: parser hardening and contract tests are mandatory.
  - A second inbound principal type exists alongside sessions and API keys, so the guard ordering in `app.module.ts` must stay correct.
  - The receiving bin changes where free receipt stock sits for tenants that use storing.
- **Risks.**
  - Delta writes without an idempotency key (mitigated in section 7, needs vendor confirmation).
  - Contract drift: autoscan's changelog is long. We pin the contract version we test against and watch the changelog.

## Open questions for the product owner

1. **Location to location.** Is "location" another **site** (as designed: via a transfer order with approval), or a **warehouse or zone inside one site** (that would be a plain bin move)?
2. **Count posting.** Should differences post automatically on finish for users with `stock.adjust`, or always through back-office review (as designed)?
3. **Receiving bin.** Is a separate receiving zone with explicit put-away wanted, or should accepting book directly to the default bin (then the storing module is unused)?
4. **autoscan Service hosting.** Will autoscan run their cloud Service or one on premises at the dealer? This decides network allow-listing and whether we need IP restrictions on the endpoint.
5. **Write retries.** Does the autoscan Service ever retry a write after a timeout? This is to be confirmed with support@autoscan.app.
6. **Customer order types.** Which autoscan task types should be on (`PartSalesOrder`, `ServiceOrder`)? Should workshop staff issue parts to a workshop order only from the scanner, or also keep the web pick drawer (as designed: both)?
