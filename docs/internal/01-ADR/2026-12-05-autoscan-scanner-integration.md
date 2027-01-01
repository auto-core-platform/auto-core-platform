---
title: "ADR-0044: autoscan Warehouse Scanner Integration via the DMS SOAP Contract"
date: "2026-12-05"
status: accepted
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

**Accepted — 2026-12-05** (Product Owner). Fit review and target design, revised after an architecture review of the open questions (see "Review resolutions") and autoscan's answers. This ADR changes no product code; section 13 splits the work into tickets, and engineering may build the phases behind the integration's module flags.

**Amended — 2026-12-06 (AS-6a / AUT-1206):** Specifies P6 branch supply (`BranchOrder` picking onto `KOM` with auto-ship on full `FinishCustomerOrder`, shipped-transfer accepting & put-away), enables PO over-deliveries and costed unordered catalog articles in accepting, and adds web transfer slip printing while keeping SOAP `Create*PrintJob` out of scope. Full specification and AS-6b ticket cut: [scanner-branch-supply.md](../02-Feature-Specs/Inventory/scanner-branch-supply.md).

**Amended — 2027-01-01 (AUT-4893):** A stocktake can be posted on its `effective_date` while that month is open. The ledger gets an optional `posting_date`; section 8 has the rules.

**Amended — 2026-12-11.** Section 14 specifies autoscan home-screen discovery for the existing warehouse modules and adds daily tyre hotel picking lists of type `DepotOrder`. The [feature spec](../02-Feature-Specs/Inventory/scanner-task-lists.md) defines eligibility, the SOAP contract and acceptance cases.

**Amends:**

- [ADR-0022](2026-08-31-site-operational-scope.md) ruling 7: a scanner request runs in a site chosen by server-side configuration, not by the session's active site (section 3).
- [Tyre storage spec](../02-Feature-Specs/Workshop/tyre-storage.md): "barcode scanning" leaves the non-goals (section 9).
- [ADR-0002](2026-04-12-ledger-based-inventory.md): reserved stock also covers sales order picks and stock transfer picks (section 10).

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
- **Every business request** extends `RequestBase`: `AuthenticationToken` (guid), `InstallationId` (guid), `UserId` (optional), `StorageLocation`, `EndpointIdentifier`. `GetHealth` is the exception: its request is empty.
- **Every business response** extends `ResponseBase`: `StatusCode`, `Message`, `DisplayMessage`. `GetHealth` returns its own `HealthResponse` (`Status` = `Healthy` / `Degraded` / `Unhealthy`, versions, system name) without a `StatusCode`.
  - A business error is HTTP 200 with a non-zero `StatusCode`, formatted `[D][T][CC][II]`:
    - `D` is a one-letter DMS id. `B`, `C`, `D`, `E` and `P` are reserved.
    - `T` is the type: `1` bad request, `2` processing error, `3` configuration error, `4` not found.
  - Success is `StatusCode` `0`.
  - HTTP errors and SOAP faults also count as errors, but the scanner then shows no detail.
- **Authentication.** The autoscan Service sends HTTP Basic credentials (a service user, or a per-scanner-user DMS user). It also sends a fixed `AuthenticationToken` guid in every body, which the DMS must compare. Azure service-to-service OAuth and Windows auth are alternatives; we do not need them.
- **Mandatory fields.** The WSDL marks many mandatory fields `minOccurs=0`. The docs rule: every field is mandatory unless tagged _Optional_. autoscan ≥ 19.0 validates this. We support autoscan **22.10.0 or later**: from that version on, containers, orders and line items are identified by `Id`, and the deprecated `PutArticleIntoStorage` (deprecated since 22.4.0, still marked required on the modules page) is not called by the storing flow we use.
- **No idempotency key, no automatic retry.** Writes such as `UpdateAcceptedArticleQuantity.QuantityDifference` are deltas. The contract has no per-write id, and autoscan confirmed (2026-12-05) that its Service sends a write once and does not retry it. On a timeout it reports the timeout to the user, although the DMS may already have committed the write; if the user then submits again, the write is duplicated.
- **autoscan-side configuration.** Barcode regexes, tyre profile and DOT-age thresholds, and which modules are on are all configured in autoscan, per endpoint, in `Settings-dmsendpoints.JSON`.

### Modules requested and their operations

Operations in **bold** are the ones autoscan requires for the minimal version of a feature.

| Request                              | autoscan module                             | Operations                                                                                                                                                                                                                                                                                              |
| ------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Article accepting                    | Article Accepting                           | **`GetArticleAcceptingContainers`**, **`InitArticleAcceptingContainer`**, **`UpdateAcceptedArticleQuantity`**, **`UpdateAcceptedArticleQuantityForLineItem`**, `FinishArticleAcceptingContainer`, `GetArticleAcceptingContainerSummaries`                                                               |
| Storing                              | Article Storing                             | **`GetArticleStoringContainers`**, **`PutArticleIntoStorageForLineItem`**, `PutArticlesIntoStorages`, `GetArticleStoringContainerSummaries` (`PutArticleIntoStorage` is deprecated, so we leave it out)                                                                                                 |
| Bin to bin, location to location     | Article Information and Storage Information | **`GetArticles`**, **`TransferArticle`** (`FromStorageCode`, `ToStorageCode`, `ToStorageLocation`, `Quantity`, `SetAsDefault`), **`UpdateStorageForArticle`**, `RemoveStorageAssignmentFromArticle`, **`GetStorageInfo`**, `RemoveArticleFromStorage`                                                   |
| Tyre module                          | Depot Order ("tire hotel")                  | **`GetDepotOrders`**, **`GetDepotOrderStorageInfo`**, **`AssignStorageToDepotOrder`**, **`RemoveDepotOrderFromStorage`**, **`RecordTireConditionsForDepotOrder`**, **`RecordWheelSetSpecificationForDepotOrder`**                                                                                       |
| Inventory acquisition                | Inventory                                   | **`GetInventoryAcquisition`**, **`InitInventoryAcquisition`** (only when `SupportsInit`), `AddInventoryAcquisitionLineItem` (only when `SupportsAddLineItem`), **`UpdateInventoryAcquisitionLineItem`** (absolute count, ≥ 0), **`FinishInventoryAcquisition`**, `GetInventoryAcquisitionSummaries`     |
| Customer orders (sales and workshop) | Customer Order                              | **`GetCustomerOrder`**, **`InitCustomerOrder`**, **`UpdateCustomerOrderLineItem`** (absolute `ActualQuantity`), **`AddCustomerOrderArticleLineItem`** (refused with a type-2 error, section 10), **`FinishCustomerOrder`**, `DeliverAllCustomerOrderLineItems`, `GetCustomerOrderSummaries` (by `Type`) |
| Always                               | General                                     | `GetHealth`                                                                                                                                                                                                                                                                                             |

**Out of scope:** Generic parts Picking, Packing, `GetCustomer` / `CreateCustomerOrder` (counter sales started on the scanner, section 10), all `Create*PrintJob` operations, article lists, and lot tracking (we answer `LotTracking.ExpirationDateMode = None`). Section 14 uses the Picking contract for tyre hotel lists of type `DepotOrder`. An unsupported operation returns a type-1 business error, never a 500.

### How the product fits today

| autoscan concept                                                     | Product today                                                                                                                                                            | Fit                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Article (`Number`, `Codes[]`)                                        | `CatalogItem` (`sku`, `ean`, `oem_numbers`)                                                                                                                              | Good. `Number` = `sku`; `Codes` = `ean` plus `oem_numbers`.                                |
| Storage (`Code`)                                                     | `StorageLocation` (`code`, unique per tenant and site), types `bin` / `staging_tote` hold stock                                                                          | Good.                                                                                      |
| `RequestBase.StorageLocation` (the "Lager")                          | `Site` (`code`) and `warehouse` root locations inside it                                                                                                                 | Good. One autoscan storage location maps to a site plus an optional warehouse (section 3). |
| Stock per storage, transferable quantity                             | `InventoryStock.quantity_on_hand − quantity_reserved`                                                                                                                    | Good.                                                                                      |
| Transfer bin → bin, warehouse → warehouse                            | **Missing.** Only cross-site `StockTransfer` (ADR-0022) and workshop picking write `TRANSFER_*` rows.                                                                    | New same-site bin move (section 6).                                                        |
| Default storage of an article (`TargetStorageCodes`, `SetAsDefault`) | **Missing.**                                                                                                                                                             | New default bin per site and warehouse (section 6).                                        |
| Accepting container                                                  | `PurchaseOrder` with `SENT` / `PARTIAL` status and `PurchaseReceiptService.receiveItems`                                                                                 | Good. Receipt already routes reserved lines into job totes.                                |
| Storing container (received, not yet put away)                       | **Missing.** Receipts land directly in the "General Bin", and that bin is resolved for the tenant's default site, not the receipt's site (bug).                          | Default-bin receipt; opt-in receiving bin and put-away lines (section 7).                  |
| Inventory acquisition                                                | **Missing.** Only manual `ADJUSTMENT` rows with reason `INVENTORY_COUNT`.                                                                                                | New count sessions (section 8).                                                            |
| Depot order (tyre hotel)                                             | `TyreSet`, `TyreSetEvent`, `TyreMeasurement` / `TyreWheelReading`. The `tyre_qr_scan_enabled` flag (AUT-1132) exists but nothing uses it.                                | Good. It needs a scannable number (section 9).                                             |
| Customer order: parts sale                                           | `SalesOrder` / `SalesOrderItem`. Stock leaves only at invoicing (`SALE_ISSUE` in `invoice-inventory.helpers.ts`), taken from unreserved stock in whichever bins have it. | Partly. No picked quantity and no pick location (section 10).                              |
| Customer order: workshop order                                       | `WorkshopOrder` → `WorkshopTask` (job) → `WorkshopTaskLineItem` with `PartsReservation`. `WorkshopPickPartsService.pickParts` moves parts into the order's staging tote. | Good. The scanner issue is the existing pick (section 10).                                 |
| Caller identity                                                      | Firebase session (a user) or tenant API key (read-only, or human-gated writes under ADR-0042)                                                                            | **Neither fits** (section 2).                                                              |
| Site of a request                                                    | Session `User.active_site_id` only (ADR-0022 ruling 7)                                                                                                                   | **Conflict** (section 3).                                                                  |

## Decision

The open questions of the first draft were discussed in an architecture review on 2026-12-05. The answers are written into the sections below. "Review resolutions" at the end summarises them; the product owner accepted them with this ADR.

### 1. One inbound SOAP endpoint, as an adapter over existing services

- **Endpoint.** `POST /api/integrations/autoscan/soap`. autoscan confirmed that it calls the full configured endpoint URL including its path, so no `/DmsEndpointService.asmx` host or path is needed. It is `@Public()` for the session guard and has its own guard (section 2). The operation is dispatched from the body's first child element; `SOAPAction` is cross-checked. The endpoint does not serve a WSDL: autoscan uses its own copy. autoscan is configured with the **direct Cloud Run URL**, not the Firebase Hosting rewrite, so the proxy chain in front of the API is known (section 2).
- **`GetHealth`.** Authenticated with the Basic credentials only (it carries no token, installation, user or site). It returns `Healthy` when the database answers, `Degraded` when the integration is disabled, `Unhealthy` otherwise. It never returns a business error.
- **XML handling.** A pinned `fast-xml-parser` (already in the lockfile transitively; it becomes a direct dependency) with entity expansion and DTDs off, plus a body-size cap. Responses come from typed serializers per operation. We do not use a generic SOAP framework: we need one binding, and its dynamic WSDL handling is attack surface we do not want.
- **Business errors.** A domain error maps to HTTP 200 with `StatusCode` `A<T><CC><II>`. Our DMS letter is `A`, which is unreserved.
  - `T`: `1` for a malformed or contract-invalid request; `2` for a business conflict (422/409 domain errors, insufficient stock, wrong status); `3` when the integration is disabled, the site is not mapped or the user is not linked; `4` when an article, storage, container, count or depot order is not found.
  - `CC`: one context per module: `01` article, `02` storage, `03` accepting, `04` storing, `05` inventory, `06` depot order, `07` customer order, `09` auth/config.
  - `Message` is technical and in English. `DisplayMessage` is localized (de/en, from the linked user's locale) through `locales/*/integrations.json`. The scanner shows it only with business errors; on success it shows its own success screen (confirmed by autoscan).
- **Auth failures and unexpected exceptions.** A failed authentication is HTTP 401 with no body detail. An unexpected exception is a SOAP fault with a trace id; stack traces never leak.
- **No business logic in the adapter.** The adapter maps contract ↔ domain and calls domain services: the ledger, purchase receipt, the new bin-move, receipt-correction, count and sales-pick services, workshop picking and tyre storage. The same services back the web UI, so the scanner and the browser cannot drift.
- **Cold starts.** autoscan's service-to-DMS timeout defaults to 60 seconds and is configurable (`ServiceToDmsTimeoutSeconds`). P0 measures the API cold start. If it can come near that timeout, the API moves to `--min-instances 1`; otherwise the setup guide sets an explicit timeout with margin. A duplicate write arises when the user sees a failure although the DMS committed the write and then submits again (autoscan does not retry; section 7). A timeout is the usual cause, so keeping responses well inside it matters.

### 2. Principal: a scanner integration acting for a linked staff user

The scanner is not an ADR-0026 API key. Its writes must not go through ADR-0042's human-gated propose pipeline: a person is standing at the shelf with the scanner, and every scan must post now. Instead:

- **`ScannerIntegration`.** One or more per tenant (`provider = AUTOSCAN`), typically one per autoscan installation or branch. It holds:
  - the Basic username and a scrypt hash of the access key (same pepper scheme as ADR-0026);
  - a hash of the `AuthenticationToken`;
  - `enabled_modules[]`;
  - `revoked_at` / `rotated_at` and a request budget.
  - Both secrets are compared in constant time. A request must pass **both** checks, and the tenant comes only from the matched integration.
  - **What the secrets prove.** `InstallationId` and `UserId` are plain body fields asserted by the autoscan Service; we cannot verify them. Trust therefore rests on the autoscan Service holding the secrets. Real isolation between branches needs **separate credentials per integration**, which is why a tenant can hold several; the setup guide recommends one per branch.
- **`ScannerInstallation`.** One row per autoscan `InstallationId`, belonging to one integration, with the storage-location mappings it may use (section 3). An unknown `InstallationId` is a type-3 error. This keeps a misconfigured installation from working on another branch's site; it is a consistency check, not an authentication step (see above). A used installation or user link is never deleted: an admin blocks it (`is_active = false`), and its scans get `A30907` (device) or `A30908` (user, also on anonymous reads). Never-used entries can be deleted (AUT-3507).
- **`ScannerUserLink`.** Maps autoscan `UserId` to a tenant `User`.
  - Every write runs **as that user**. Today only manual adjustments and the stock import set the ledger's `created_by_user_id`; purchase receipt, workshop pick and sale issue leave it empty. P1 therefore stamps `created_by_user_id` from the request principal in `LedgerService` for every caller, web included, and in the invoice helper (`invoice-inventory.helpers.ts`), which writes `SALE_ISSUE` rows directly instead of through the ledger. Tyre events, picks and count entries already carry a user.
  - The user's permissions come from the operation table entry of the web operation the scanner call stands for, checked as for a web request (table below). Site membership is enforced.

  | Scanner operations                                        | Permission (existing unless marked new)                                                                                                        |
  | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
  | `GetArticles`, `GetStorageInfo`                           | `stock.read`                                                                                                                                   |
  | `TransferArticle`, default-bin operations, put-away       | `stock.move` (new, BACK_OFFICE); `GetArticleStoringContainers` checks `purchase.order.read` or `stock.transfer.read` per container             |
  | Accepting reads / writes, receipt reversal                | `purchase.order.read` / `purchase.order.receive` for POs (not `stock.receive`); `stock.transfer.read` / `stock.transfer.receive` for transfers |
  | Inventory acquisition operations                          | `stock.count` (new, BACK_OFFICE); posting stays `stock.adjust` (ADMINS)                                                                        |
  | `GetDepotOrders`, `GetDepotOrderStorageInfo`              | `tyre.set.read`                                                                                                                                |
  | `AssignStorageToDepotOrder`                               | `tyre.set.check_in` or `tyre.set.move`, by set status                                                                                          |
  | `RemoveDepotOrderFromStorage`                             | `tyre.set.check_out`                                                                                                                           |
  | `RecordTireConditionsForDepotOrder`                       | `tyre.set.inspect` and `tyre.measurement.create` (BACK_OFFICE_TECH: mechanics may record)                                                      |
  | `RecordWheelSetSpecificationForDepotOrder`                | `tyre.set.update`                                                                                                                              |
  | Workshop customer order reads / issue                     | `workshop.order.read` / `workshop.parts.pick`                                                                                                  |
  | Sales customer order reads / issue                        | `sales.order.read` / `sales.order.update`                                                                                                      |
  | Branch customer order (`BranchOrder`) reads / pick & ship | `stock.transfer.read` / `stock.transfer.ship`                                                                                                  |
  - `workshop.parts.pick` is back-office only today, so mechanics cannot issue parts from the scanner. That is deliberate; a workshop without a parts clerk needs a custom role (ADR-0034).
  - An unlinked or inactive user gets a type-3 error on writes. Reads are allowed only if the integration enables `anonymous_reads`; the default is off.

- **Audit and rate limiting.** A request log follows the ADR-0026 audit pattern: operation, installation, user link, site, outcome, status code and latency, and never the body. The duplicate hint uses the separate `ScannerWrite` rows (section 7), which hold no request body, only internal references (ids, quantity, fingerprint).
- **IP allowlist.** Optional per integration, as defence in depth only; the secrets stay the real control. The pilot dealers use the autoscan **cloud** Service, so the allowlist can hold autoscan's published egress ranges once autoscan provides them. It can only be built after `http-security.ts` stops trusting every proxy hop (`trust proxy` is `true` today, so the client controls `req.ip` through `X-Forwarded-For`). The scanner calls the direct Cloud Run URL, where exactly one hop (the Google front end) is trusted. The Firebase Hosting path adds further proxies; P0 verifies the hop count per ingress path before the setting changes, because IP throttling depends on it too.
- **Data processing.** The pilot dealers use autoscan's cloud Service, so AUTOSCAN GmbH processes customer names and licence plates (depot orders, customer orders). A data processing agreement (AVV) between each dealer and AUTOSCAN GmbH is **required** before the integration is enabled. The settings page shows the data processing agreement (AVV) requirement in an `InfoHint`.

### 3. Site and warehouse resolution (amends ADR-0022 ruling 7 for this principal only)

- **Mapping.** autoscan's `RequestBase.StorageLocation` (its "Lager") maps through `ScannerInstallation` to a **site plus an optional `warehouse` root location** in that site. Dealers often run several stock areas in one branch (parts, tyres, accessories, bulk oil); each becomes one autoscan storage location mapped to the same site with a different warehouse root. Without a warehouse root the whole site is in scope.
- **Membership.** The linked user must hold an active `SiteMembership` on the site.
- **Context.** The adapter runs each request inside a new `runWithExplicitSite(siteId, fn)`. It must cover **both** site context services, `src/site/site-context.service.ts` (ledger, receipt) and `src/common/services/site-context.service.ts` (workshop picking), and must never change the user's stored `active_site_id`. Otherwise a scan would switch the same person's open web session to another site.
- **Ledger scope.** The ledger's default `authorizedSiteIds` is every site the user is a member of (`SiteContextService.listAuthorizedSiteIds`), and the reused services call the ledger without options. `runWithExplicitSite` therefore also narrows `listAuthorizedSiteIds()` to the explicit site, so no service has to pass anything and a write cannot land in another member site.
- **Failure.** An empty or unknown code is a type-3 error. There is no session fallback.

### 4. Identifier mapping

| Contract field                                | Product value                                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Article.Number`, `ArticleNumber`             | `CatalogItem.sku`                                                                                                                                                                         |
| `Article.DescriptiveNumber`                   | `sku` with formatting, or `external_article_id`                                                                                                                                           |
| `Article.Codes[].Value`                       | `ean`, each `oem_numbers[]` entry, and `sku` (`QuantityPerUnit` 1)                                                                                                                        |
| `GetArticles.Barcode`                         | Exact match on `sku`, then `ean`, then OEM number, then the successor of a superseded number (`superseded_by_id`). Several matches are all returned; autoscan lets the user pick.         |
| `StorageCode`, `Storage.Code`                 | `StorageLocation.code` in the request's site and warehouse root. Parts modules accept stock-enabled types (`bin`, `staging_tote`); the tyre module accepts `customer_storage` only (AUT-2662).  |
| `*.Id` of containers, counts and depot orders | Our UUIDs                                                                                                                                                                                 |
| `*.Number`                                    | Human document numbers: purchase, sales, workshop and stock transfer (`T:` prefixed) order numbers with the tenant's prefixes, stocktake `IV-YYYY-NNNN` (new), tyre set `TS-NNNNNN` (new) |
| Quantities                                    | `decimal`, rounded to the 3 decimals of `Decimal(10,3)`. Units come from `CatalogItem.unit`.                                                                                              |

New prefixes avoid the existing ones: `RE-` is the default invoice prefix and `INV-` reads as invoice.

### 5. Article and storage information (read)

- **`GetArticles`.** Returns `AvailableQuantity` and `ActualStorages[]` for the request's site and warehouse: one row per stock location, with `Quantity = on_hand` and `TransferableQuantity = on_hand − reserved`. `TargetStorageCodes` holds the default bin (section 6). `CustomerOrderReservations` is filled from open `PartsReservation`s, sales order picks and stock transfer picks (section 10): the contract order number (`W:` / `S:` / `T:` prefixed, section 10) as `CustomerOrderNumber`, customer or target site name.
- **`GetStorageInfo`.** Lists every article with on-hand stock in that location.

### 6. Bin-to-bin and location-to-location transfer

- **New `StockMoveService.moveWithinSite`.** One ledger posting group (`movement_group_id`) with `TRANSFER_OUT` on the source and `TRANSFER_IN` on the target.
  - Cost basis is the current moving average, so there is no valuation effect.
  - Stock rows are locked in sorted key order, the same order `pickParts` uses, so the scanner and the web app cannot deadlock.
  - It refuses to move reserved quantity (`quantity > on_hand − reserved` → `A2..`). Reserved stock (workshop reservations, sales picks, transfer picks) only leaves through its own flow.
  - Source and target must be stock-enabled locations in the same site.
  - The web inventory page gets the same action, "Umlagern", with a new permission `stock.move` (BACK_OFFICE).
- **"Location to location" means another warehouse in the same site.** `TransferArticle` with `ToStorageLocation` set to another autoscan storage location that maps to the **same site** is a plain `moveWithinSite`, because bin codes are unique per site. Without `ToStorageLocation` it is a bin move inside the current warehouse.
- **Another site is refused** (`A20103`, "Standortwechsel nur über Umlagerungsauftrag"). Creating a `REQUESTED` `StockTransfer` from a scan would be wrong: the part is physically moved at once, but a requested transfer neither reserves nor moves stock, needs an admin approval, and ships in one go. Branch supply runs through the transfer's own steps (sections 7 and 10, and [scanner-branch-supply.md](../02-Feature-Specs/Inventory/scanner-branch-supply.md)): autoscan's `BranchOrder` customer order type for **picking an approved transfer** at the source branch, and **receiving a shipped transfer** as an accepting container at the target branch. Cross-GmbH moves stay refused (type 2).
- **Default bin.** New `CatalogItemDefaultLocation`: tenant, site, optional warehouse root, item and location, unique per (tenant, site, warehouse root, item). Each autoscan storage location therefore has its own default, and it always lies inside that warehouse. Lookups use the request's warehouse root, then the site-wide default (no warehouse root), and ignore a default outside the request scope.
  - `UpdateStorageForArticle` sets it.
  - `RemoveStorageAssignmentFromArticle` and `RemoveArticleFromStorage` clear it. Both are refused if the bin still holds stock of that item, because removing an assignment must never silently remove stock.
  - `TransferArticle.SetAsDefault = true` sets it to the target.

### 7. Article accepting (goods receipt) and storing (put-away)

**Accepting container = purchase order or shipped stock transfer (amended AS-6a).**

- **Which purchase orders appear.** Status `SENT`, `PARTIAL`, or (amended AS-6a) `COMPLETED` while the site is active, `site_id` = request site. Orders without a site are not shown. `COMPLETED` orders remain receivable on the scanner so over-deliveries and extra unordered articles in the same delivery are not blocked after the last ordered unit is scanned (`Finished` summaries still show the last 7 days).
- **Which stock transfers appear (amended AS-6a).** Same-GmbH `StockTransfer` in status `SHIPPED` with `to_site_id` = request site and `shipped_qty > 0` (`Number = T:<transfer_number>`, `DescriptiveNumber = <transfer_number>`, `Vendor` = `from_site` code and name; source-bin ids and codes from `from_site` stay redacted per ADR-0022 §6). Cross-GmbH transfers stay refused (type 2). A plain container number matching both a PO and a shipped transfer is refused (`A10303`). `New` summary = nothing received/returned yet; `Edited` = partly received/returned; `Finished` = `COMPLETED` in the last 7 days.
- **Lines.**
  - On a PO: one per PO item: `TargetQuantity = quantity`, `ActualQuantity = quantity_received`, `HasTargetQuantity = true` for ordered lines, or `TargetQuantity = 0` / `HasTargetQuantity = false` for unordered lines (`quantity = 0`, omitted if reversed back to `quantity_received = 0`). A scanned successor of a superseded ordered article resolves to the ordered line.
  - On a transfer: one per shipped line (`shipped_qty > 0`): `TargetQuantity = shipped_qty − returned_qty`, `ActualQuantity = received_qty`, `HasTargetQuantity = true`. Only exact `CatalogItem` matches (`sku`, `ean`, `oem_numbers`, no supersession), because `in_transit` holds the exact shipped item.
- **Container flags, over-deliveries and unordered articles (amended AS-6a).**
  - **Purchase orders (`EnableAddingOfNewArticles = true`):** Over-deliveries on ordered lines post at `poItem.unit_cost`; on lines with an allocated `PartsReservation`, only the open reservation remainder (`min(diff, max(0, reservation.quantity − reservation.quantity_received))`) stages into the job tote, and any excess posts as separate free stock into `WE` / default bin / General Bin with its own `ScannerReceipt` and an over-delivery `Warning` notice. Unordered `CatalogItem` scans (`UpdateAcceptedArticleQuantity`) require a positive cost (`VendorArticle.last_cost > 0`, else `CatalogItem.cost_price > 0`; otherwise refused with `A20307`) so moving-average valuation is never diluted by `0.00` or an unvalued gap; they reuse or append a `quantity = 0` PO item into free stock with an unordered `Warning` notice. `determinePostReceiptStatus` and `recomputePurchaseOrderStatus` compute `COMPLETED` over ordered lines (`quantity > 0`), falling back to `totalReceived > 0` only when a PO has no ordered lines.
  - **Shipped transfers (`EnableAddingOfNewArticles = false`):** Unordered articles (`A20304`), over-receipt above `shipped_qty − returned_qty` (`A20302`), and negative scans (`QuantityDifference < 0`, refused with `A20306` — corrections and physical returns run in the web app) stay refused.
  - `RequiresFinish = false` for both, because PO and transfer statuses derive from quantities.
- **Notices.** Notices tell the user when a PO line is reserved for a workshop order (straight to the job tote), over-delivered, or unordered, or when a transfer line had web returns.
- **Where free stock lands: the article's default bin.** At most dealers receipt and put-away are one step: the parts clerk opens the delivery, scans each part and puts it on its shelf. `UpdateAcceptedArticleQuantity(ForLineItem)` therefore calls `PurchaseReceiptService.receiveItems` (or the scanner PO over-delivery/unordered receipt path) with the article's default bin in the request's site as `locationId`. Without a default bin it uses the warehouse's General Bin. Reserved lines keep today's routing to the job tote up to the reservation quantity. On a **shipped transfer**, first receipt freezes `line.dest_location_id` (ADR-0022 §6): if `dest_location_id` is already set, it must receive there; otherwise it selects `WE` (if configured), else default bin, else General Bin, posts `in_transit → dest` via `StockTransferLedgerPostingService.writeSettlementLedgerPairs`, and settles `SHIPPED → COMPLETED` via `StockTransferCommandService.settleTransfer`.
- **Prerequisite fix.** `resolveWarehouseAndGeneralBin` picks the tenant's default site and an arbitrary warehouse, so a purchase order received at another site books into the wrong site's General Bin. It must resolve the General Bin of the receipt's own site and warehouse first. This is a bug today, independent of the scanner.
- **Corrections.** On a **purchase order**, a negative `QuantityDifference` (mis-scan) runs a new **receipt reversal**, not `receiveItems` (which only accepts positive quantities); on a **stock transfer**, negative scans are refused (`A20306`) and corrections/returns go through the web app (`returnTransfer` or bin move):
  - Every scanner PO receipt writes a `ScannerReceipt` row (installation, user, purchase order item, quantity, target location, unit cost, the created ledger row id). `LedgerService.recordTransactions` and `receiveItems` return nothing today, so both are extended to return the created row ids. It is the data source for the cap: a reversal is capped at the scanner-received quantity on that line, at `quantity_received − quantity_invoiced` (purchase invoices are matched against that), and at the available stock (`on_hand − reserved`) in the bin the receipt went to.
  - It posts a negative `PURCHASE_RECEIPT` row and records which scanner receipts it reverses, and by how much, in a new `ScannerReceiptReversal` table (scanner receipt, reversal ledger row, quantity). `reversal_of_transaction_id` is not used: it is unique per original row and allows only one full reversal, while scanner corrections are partial and repeated. The reversal then lowers `quantity_received`, and undoes the job-tote staging of a reserved line. Valuation: today only negative `ADJUSTMENT` rows recompute the moving average; a negative receipt would leave at the current average and keep the price difference in the pool. The valuation math is extended so a receipt reversal removes value at the unit cost of the scanner receipts it reverses, taken from `ScannerReceiptReversal`.
  - The order status is derived again with `determinePostReceiptStatus`, extended so that nothing received means `SENT`. A `COMPLETED` order therefore returns to `PARTIAL` or `SENT` (guarded transition).
- **Repeated writes.** autoscan does not retry, so a duplicate only arises when the user sees a failure for a write the DMS had in fact committed and submits it again. Causes include our response exceeding `ServiceToDmsTimeoutSeconds` (for example on a cold start, which our own request timing does not see), and the scanner losing its connection or hitting the separate `ClientToServiceTimeoutSeconds` while our write took milliseconds. None of these is reliably detectable on our side. The contract has no request id, so the DMS cannot tell such a resubmission from a legitimate repeat scan (four identical oil filters scanned one after another with `QuantityDifference = 1` produce identical requests). A time-window dedupe would swallow the legitimate scans, so there is none. Instead:
  - Writes on the same line are serialised with a transaction-scoped advisory lock, so a resubmission that arrives while the timed-out request is still running waits for it and then sees its result in the totals.
  - Every delta response returns absolute totals (`AcceptingRecords`, line `ActualQuantity`), so the user always sees the real total.
  - Every delta write (accepting, receipt reversal, `TransferArticle`, put-away) writes a **`ScannerWrite`** row: installation, user, operation, catalog item id, signed quantity, source and target location ids, the purchase order item, stock transfer line (amended AS-6a) or put-away line id where applicable, the created ledger row ids (or `movement_group_id`), a fingerprint (hash of operation, target line or article and bins, and quantity) for matching, `committed_at`, and whether it was flagged as a likely duplicate. It holds no request body, only these internal references, so back office can see and correct the exact booking.
  - **Where the user sees it.** autoscan confirmed that the scanner does **not** show `DisplayMessage` on a successful response; it shows its own success screen. The hint is never sent as a non-zero `StatusCode` either: the write is posted, and a reported failure would prompt exactly the resubmission we want to avoid. So the total and the hint travel only in contract data the scanner displays:
    - **Accepting** (`UpdateAcceptedArticleQuantity*`) and **`PutArticleIntoStorageForLineItem`**: the total in the returned line (`ActualQuantity`, plus `AcceptingRecords` for accepting). When a write has the same installation, user and fingerprint as a `ScannerWrite` committed between 20 seconds and 10 minutes earlier, it is still posted, and the line's `AdditionalInfo` and a `Warning` in the container's `Notices` (on its next `Get` / `Init`) say "Gleiche Buchung vor X min erfolgreich. Doppelt erfasst?". Identical scans less than 20 seconds apart are the normal pattern of scanning several equal articles one by one and are not flagged. The hint does not depend on measured durations, because the causes above cannot be measured.
    - **`PutArticlesIntoStorages`**: the response has no fields beyond `ResponseBase`. Total and hint appear in the storing container's line quantities and `Notices` on the next `GetArticleStoringContainers`.
    - **`TransferArticle`**: the total is visible in the returned `Article` with its storages and quantities, but there is no line or container to carry a hint. A likely duplicate transfer is therefore **not shown on the scanner**.
    - **Back office.** Every flagged write, for all operations, appears in a "Mögliche Doppelbuchungen" list on the scanner settings page (operation, user, article, quantity, both times). Back office checks it and corrects with a normal reversal or bin move; nothing is reversed automatically.
    - The user corrects on the scanner with a negative scan where the operation allows it.
  - **P2 acceptance check:** on a real scanner, confirm that the line `AdditionalInfo` and the container `Notices` are visible in accepting and storing.
  - The setup guide tells users to reopen the container and check the shown total before scanning again after a timeout or connection error. On a timeout autoscan shows its own message and drops our response, so we cannot send that advice at that moment.
  - Exact dedupe would need a unique id per logical write, reused on resubmission. The contract has none (confirmed by autoscan). If a future contract version adds one, a `ScannerCommand` row keyed on it gives exact dedupe, like `StockTransferCommand`.
  - The same lock and totals apply to the other delta writes: `TransferArticle`, `PutArticleIntoStorageForLineItem` and `PutArticlesIntoStorages`.
- **`FinishArticleAcceptingContainer`.** A no-op that succeeds. `GetArticleAcceptingContainerSummaries` maps `New` to POs or shipped transfers with nothing received, `Edited` to `PARTIAL` POs or partly received/returned transfers, and `Finished` to `COMPLETED` POs or transfers in the last 7 days.

**Storing (put-away) is opt-in per site.**

- **Off by default.** With default-bin receipt there is nothing to put away, and the storing module stays off.
- **On.** A site that wants a receiving zone sets one **receiving bin** (`type = bin`, `is_system = true`, code `WE`) on its scanner mapping. It must be a `bin`: staging totes are excluded from availability and invoicing, so a part delivered at 7:00 could not be sold at the counter until someone put it away. Accepting then books free stock into that bin and creates a **`PutawayLine`** (tenant, site, nullable `purchase_order_item_id` XOR nullable `stock_transfer_line_id`, catalog item, `quantity_received`, `quantity_stored`, status `OPEN` / `DONE`).
- **Container.** `GetArticleStoringContainers` groups the open lines per purchase order (`VendorName` = vendor name) or per stock transfer (`Number = T:<transfer_number>`, `VendorName` = `from_site.name`, filtered by `purchase.order.read` / `stock.transfer.read`). `StoragesToPut` and `TargetStorageCodes` show the default bin.
- **`PutArticleIntoStorageForLineItem`** runs `moveWithinSite` from the receiving bin to `StorageCode` and increments `quantity_stored`. It may store less than received; storing more than is still open is refused, regardless of autoscan's `AllowActualQuantityToBeMoreThanTargetQuantity`. A PO receipt reversal is then capped at the line's not-yet-stored quantity.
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
  - **Posting date (amended AUT-4893).** The person who posts chooses between two days: `effective_date`, when it is in the past and the company's period is open, or today. The chosen day is stored as `posting_date` on the count and its ledger rows; `createdAt` and `seq` stay the real time and order. Nothing else is backdated: goods receipts, issues and transfers have no posting date, and a reversal is booked on its own day.
    - **Quantity and value do not depend on the day.** The value is the average at the moment of posting; later movements are not valued again.
    - **Lock date.** It is read in the posting transaction under the lock of the finance settings, held until the commit. Posting and setting a lock date therefore wait for each other, and one of them is refused.
    - **Accounting day** = `posting_date`, else the day of `createdAt` (`inventory/ledger-posting-day.ts`). Accounting export, its control list and the stock value of a past day use it. Rows from before have no `posting_date` and keep their day.
  - A line whose posting would take on-hand below the reserved quantity is **blocked**, not just flagged: availability checks fail hard on such stock rows and would break invoicing and picking of that article. The reservations or picks must be released first.
- **Blind counts.** With `blind_count` set, `TargetQuantity` is 0 on the scanner.
- **Later:** rolling cycle counts with a per-tenant tolerance for auto-approval in the web app. Never auto-posting on a scanner finish.

### 9. Tyre module (depot order = tyre set)

- **Scannable number.** New `TyreSet.number`, sequential per tenant (`TS-NNNNNN`). The existing tag (`TyreSetPrintTag`) prints it as a QR code behind `tyre_qr_scan_enabled`. Storage codes are `StorageLocation.code` of the tyre racks (`customer_storage`, section 4).
- **`GetDepotOrders`.**
  - It returns sets whose `Filter` matches the number, label, licence plate, VIN or customer name.
  - `Customer`, `Vehicle`, `StorageCode`, `StorageChangeDate` and `Wheels` come from the set and its latest `TyreMeasurement`.
  - `StoredRelatedDepotOrder` is the vehicle's other set that is `IN_STORAGE`, for the swap flow.
  - `AllowRemoveFromStorage = status IN_STORAGE`.
- **`AssignStorageToDepotOrder`.** Status `NEW` or `ON_VEHICLE` → the existing **check-in**. Status `IN_STORAGE` → the existing **move**. Both write a `TyreSetEvent`.
  - The target must be a tyre rack (`customer_storage`); a `bin` code is unknown to the tyre module (type 4). A rack holds many sets, so there is no occupancy check and `Force` is ignored (AUT-2662).
- **`RemoveDepotOrderFromStorage`.** The existing **check-out**, which sets `ON_VEHICLE`. It works for sets without a vehicle too, as the web check-out does today; it only needs a vehicle when wheel readings are sent, and the scanner sends none here.
- **`RecordTireConditionsForDepotOrder`.**
  - Creates a `TyreMeasurement` with the new source `SCANNER` (enum value added by migration) and four `TyreWheelReading`s (FL, FR, RL, RR). `ProfileDepth` is stored as the middle tread value, which is required: a nil `ProfileDepth` is a type-1 error.
  - A measurement needs the set's vehicle (non-null column). For a set without a vehicle the call is refused (type 2).
  - `Damages[]` go into a new `damages String[]` column on `TyreWheelReading`, `AdditionalDamageNotes` into the `note` of the `INSPECTED` event (`TyreMeasurement` has no note column). `evaluation` stays the computed threshold result.
  - It also writes an `INSPECTED` event.
  - A repeated identical reading (same content hash since the set's last event other than `INSPECTED`) returns success without a second measurement. A check-out and check-in in between makes it a new reading.
- **`RecordWheelSetSpecificationForDepotOrder`.** Updates `brand`, `model`, `dimension` (`Width/WidthHeightRatio RDiameter LoadCapacitySpeedIndex`), `rim_type` and `dot_codes` on the set (in FL, FR, RL, RR order). It creates no measurement, because it carries no tread depth. Brand, model and dimension are read per axle: where they differ the set stores `front · rear`, and an axle that is not sent keeps its value (`AllowDivergentAxleSpecifications` is `true`).
  - `parseTyreDot` validates DOT codes. An invalid DOT is a type-1 error.
- **Value lists.** `TireManufacturerValues`, `RimTypeValues` and the other value lists come from tenant tyre settings. Phase 1 returns static lists.
- **Thresholds.** autoscan configures its own profile-depth and DOT-age thresholds. The setup guide must tell admins to keep them equal to our tyre report settings.

### 10. Customer orders (sales orders, workshop orders and branch transfers)

autoscan's Customer Order module is one flow for any document that issues parts: find the order, open it, scan articles against its lines, finish. `GetCustomerOrderSummaries.Type` carries the task types configured in autoscan (`TasksConfiguration.CustomerOrderTaskTypes`). We serve all three types (amended AS-6a); each summaries response names its one type in `Type`:

| autoscan `Type`  | Product document                                                                                 | Order number          |
| ---------------- | ------------------------------------------------------------------------------------------------ | --------------------- |
| `PartSalesOrder` | `SalesOrder` in status `CONFIRMED` or `IN_PROGRESS` at the request site                          | sales order number    |
| `ServiceOrder`   | `WorkshopOrder` in status `INTAKE` or `IN_PROGRESS` at the request site                          | workshop order number |
| `BranchOrder`    | Same-GmbH `StockTransfer` in status `APPROVED` at `from_site_id` with `approved_qty > 0` (AS-6a) | transfer number       |

`GetCustomerOrderSummariesResponse` carries a single `Type`, so each call returns one type; without a `Type` the default is `ServiceOrder`.

**Order numbers.** `GetCustomerOrder` only carries a `Number`, and `CustomerOrderSummary` has no `Id`. Our order prefixes are configurable per tenant, so order numbers can collide across types. The contract `Number` is therefore self-discriminating: `S:` plus the sales order number, `W:` plus the workshop order number, or `T:` plus the transfer number, with the plain document number in `DescriptiveNumber`. Order documents print a barcode with the contract `Number`. A plain number typed on the scanner is looked up across all three tables at the request site and refused (`A10702`) if it matches more than one. Later calls (`InitCustomerOrder` and line updates) use the returned `Id`. Sales orders without a site are not shown; cross-GmbH transfers stay refused (type 2).

**Shared rules across types.**

- **Issuing never sells or consumes.** Stock leaves the books at invoicing for sales orders, at consumption for workshop orders, and on shipment into `in_transit` for branch transfers (only once all approved quantities are picked and `FinishCustomerOrder` ships). Valuation timing does not change.
- **`UpdateCustomerOrderLineItem.ActualQuantity` is absolute** (the issued total). We post the difference to the stored issued quantity, computed under a row lock on the order line and with stock rows locked in sorted order (section 6). That makes plain retries safe. A delayed stale request could still roll a newer total back; the response always returns the stored total, so the user sees it.
- **Source bin.** The request has no storage code, so the DMS chooses, in this order: the line's reserved/frozen location (`line.source_location_id` on an approved transfer when already set), the item's default bin (section 6), then other bins in the site and warehouse by available quantity, then code. `StoragesToPickFrom` lists them. Stock reserved for another order is never taken.
- **`TargetQuantity` is read-only from the scanner.** A request whose `TargetQuantity` differs from ours is a type-2 error. Ordered/approved quantities stay in the web app.
- **Over-issue** (`ActualQuantity > TargetQuantity`) is refused (type 2).
- **`DeliverAllCustomerOrderLineItems`** issues every open line to its target in one transaction: all or nothing.
- **`FinishCustomerOrder`** never invoices or consumes. For `PartSalesOrder` it completes a fully picked order; for `BranchOrder` it ships (`APPROVED → SHIPPED`) **only** when every line with `approved_qty > 0` is fully picked, and otherwise keeps the transfer `APPROVED` on `KOM` with short-line `Warning` notices on subsequent reads. `AttributeFields` are not used.
- **Labour lines** (`CustomerOrderLaborLineItems`) are not sent; the contract marks them for future use.
- **Permissions.** Issuing needs the linked user's `workshop.parts.pick` (workshop), `sales.order.update` (sales), or `stock.transfer.ship` (branch transfer) permission.
- **Both channels stay.** Workshop parts can be issued from the scanner and from the web pick drawer; bulk oil, small parts, release and shipping happen at the desk. Both go through the same service and locks.

**Sales order (`PartSalesOrder`): picking reserves stock on a pick location.**

- **Pick location.** Each site gets a system **pick location** (`type = bin`, `is_system = true`, code `KOM`, "Kommissionierplatz"), the shelf or counter where picked orders wait. Picking moves the part there with `moveWithinSite` and reserves it, so the books match where the part physically is. Leaving picked stock on its shelf would make every count of that shelf report a false shortage. A staging tote is not used, because totes are excluded from availability and invoicing.
- **Prerequisite: stable sales order lines.** Today every web update deletes and recreates all `SalesOrderItem` rows, so line ids change. P5 first switches the item update to a diff (update, insert, delete by id). Deleting a line with picks releases them first.
- **New `SalesOrderItemPick`.** Sales order item, catalog item, source location, pick location, quantity, `released_quantity`, `consumed_quantity`, user, timestamps. Picking raises `InventoryStock.quantity_reserved` on the pick location by the same quantity.
- **Reservation invariant.** `AtpService.reconcileStock` defines reserved quantity as the sum of open `ON_HAND` `PartsReservation`s. It is extended to "open workshop reservations plus open sales picks plus open stock transfer picks" (amended AS-6a), otherwise reconciliation reports a false invariant break.
- **Lines.** Only items with a `catalog_item_id`; free-text lines are not sent. `ActualQuantity` = picked − released. A lower `ActualQuantity` from the scanner releases the difference back to its source bin.
- **Status.** `InitCustomerOrder` moves `CONFIRMED → IN_PROGRESS` (guarded). `FinishCustomerOrder` moves `IN_PROGRESS → COMPLETED` when every line is fully picked; otherwise the order stays `IN_PROGRESS`.
- **Invoicing change.** Invoice items have no link to sales order lines, and there is no partial sales invoice: the invoice copies all order items and the order moves to `INVOICED`. So when an invoice created from a sales order deducts stock, `invoice-inventory.helpers.ts` first consumes the order's open picks **per catalog item**: `SALE_ISSUE` from the pick location and release of the reservation. Today's allocation skips reserved stock, so without this step the order's own picks would block its own invoice. Any quantity beyond the picks falls back to today's allocation. The invoice stays the one `SALE_ISSUE` posting. Once the invoice is issued the order is no longer offered to the scanner; a draft invoice does not count (AUT-3372).
- **Web picking (AUT-3372).** `POST /api/sales-orders/:id/picks` ("Bereitgelegt", one line or all article lines, `sales.order.update`) sets the picked total to the ordered quantity through the same totals path as the scanner, in the order's own site, so a repeated click books nothing. Web and scanner pick until the invoice is issued. A draft order is refused on the scanner with `A20714`, an invoiced one with `A20715`; an unknown number stays not found.
- **Release.** Picked stock goes back to its source bin (reservation released, `moveWithinSite` back) when:
  - the user runs "Kommissionierung zurücksetzen" on the order or a line in the web app;
  - a web edit lowers a line below its picked quantity (the excess is released);
  - the order's invoice deducts stock: the invoice's draft items can still be edited, so any pick quantity the invoice does not consume is released back to its source bin in the same transaction. The order is `INVOICED` afterwards and nothing may stay reserved on `KOM`;
  - the order is deleted. Only `DRAFT` orders can be deleted;
  - the order is cancelled (AUT-3360): an order without an invoice gets `CANCELLED` with a reason, and its picks are released in the same transaction.
- **As built (AS-5e).** The scanner adapter handles `PartSalesOrder` beside `ServiceOrder`: summaries list open sales orders of the site that have an article line; a plain number is looked up in both tables. `UpdateCustomerOrderLineItem` and `DeliverAll` call `SalesPickService.setPickedTotals`, which turns absolute totals into picks or releases under the line locks in one transaction. `InitCustomerOrder` moves `CONFIRMED → IN_PROGRESS`; `FinishCustomerOrder` moves `IN_PROGRESS → COMPLETED` only when every line is fully picked; an order above the customer's credit limit stays `IN_PROGRESS` and is refused with `A20713` (AUT-4520: completing it needs a reason in the web app). `FinishCustomerOrderResponse` has no `Notices` field, so lines still short show as a `Warning` notice on `GetCustomerOrder` and `InitCustomerOrder` of a started order, and as `NoticeSummary` in the summaries. Add-article is refused with `A20709`, not enough free stock with `A20710`. A cancelled sales order (AUT-3360) is refused with `A20712`, by number, by id and when it is cancelled while being picked; summaries leave it out. The sales order detail page shows the Code 128 of `S:` + number (card "Scanner-Code") for printing.
- **`AddCustomerOrderArticleLineItem`** is refused for sales orders too (type 2, "Artikel im Verkaufsauftrag hinzufügen"). The request carries no quantity, a target of 0 could never be picked (over-issue is refused), and a zero-quantity line breaks invoicing. Lines are added in the web app.

**Branch order (`BranchOrder`): picking onto `KOM` and auto-ship on full finish (amended AS-6a).**

- **New `StockTransferLinePick`.** Mirrors `SalesOrderItemPick`: `stock_transfer_line_id`, `catalog_item_id`, `source_location_id`, `pick_location_id` (`KOM` on `from_site`), `quantity`, `released_quantity`, `consumed_quantity`, `user_id`, timestamps. `AtpService.reconcileStock` includes open transfer picks on `KOM`.
- **Picking and source-bin freeze.** Only lines with `approved_qty > 0` appear (`TargetQuantity = approved_qty`, `ActualQuantity = open picked qty`). If `line.source_location_id` is already set on the transfer line, picking takes strictly from that bin (`A20710` if short); otherwise it follows the ADR-0044 source-bin order. Lowering `ActualQuantity` releases the delta LIFO from `KOM` back to `StockTransferLinePick.source_location_id`.
- **Partial picking and ship step (no short-shipping).** `InitCustomerOrder` keeps `StockTransfer.status = APPROVED`. `FinishCustomerOrder` auto-ships (`APPROVED → SHIPPED`, releasing `KOM` reservations, marking picks consumed, posting `TRANSFER_OUT(KOM)` + `TRANSFER_IN(in_transit)`, setting `shipped_qty = approved_qty`, `source_location_id = KOM`, `version + 1`, `shipped_by_user_id`, and emitting realtime update) **only** when every `approved_qty > 0` line is fully picked. When any line is short, the transfer stays `APPROVED` with open picks reserved on `KOM`, and subsequent `GetCustomerOrder` / `InitCustomerOrder` / summary calls carry short-line `Warning` notices. Short-shipping (`shipped_qty < approved_qty`) stays disallowed per [ADR-0022](2026-08-31-site-operational-scope.md).
- **Web ship, cancel and release.** Web `ship` consumes full `KOM` picks directly or tops up partial picks from the chosen `sourceLocationId` onto `KOM` before shipping `approved_qty` to `in_transit`. Cancelling an `APPROVED` transfer releases open picks back to their source bins. `POST /api/stock-transfers/:id/release-picks` ("Kommissionierung zurücksetzen", `stock.transfer.ship`) releases open picks explicitly.
- **`AddCustomerOrderArticleLineItem`** is refused (`A20711`, type 2, "Teile in der Umlagerung im Web hinzufügen"). Cross-GmbH transfers stay refused (type 2). See [scanner-branch-supply.md](../02-Feature-Specs/Inventory/scanner-branch-supply.md).

**Workshop order (`ServiceOrder`).**

- **Jobs.** Each `WorkshopTask` is a `CustomerOrderJob`: `Number` = task id, `DescriptiveNumber` = sequence, `Name` = title. Each part line carries its job.
- **Lines.** Part line items with a `PartsReservation`. `TargetQuantity` = reservation quantity without what was returned for good (amended AUT-4827): the larger of the reservation quantity minus `quantity_returned`, and the reservation quantity capped at the line quantity. A staged part that went back but is still needed therefore still counts. `ActualQuantity` = `quantity_staged + quantity_consumed` (consumption moves quantity from staged to consumed).
- **Issuing calls the existing `WorkshopPickPartsService.pickParts`** with the order's `staging_location_id`. When the order has none, the integration's default workshop tote for the site is used and set on the order, as the pick drawer does. The absolute-to-delta conversion reads the issued quantity under the same locks `pickParts` takes, so a drawer pick in between cannot be issued twice.
- **Which lines can be issued.** `ON_HAND` reservations in status `OPEN` are issuable; that is what `pickParts` accepts. `STAGED` means already issued. `REQUISITION` reservations that are not received yet (`OPEN`, `ORDERED`) come with a `Warning` notice and cannot be issued. Parts received against an allocated purchase order are already in the tote (section 7) and show as issued.
- **As built (AS-5a).** The integration has no tote setting yet, so a workshop order without a tote gets the free staging tote of the site with the lowest code (no open workshop order uses it); none free is a type-2 error. `FinishCustomerOrderResponse` has no `Notices` field in the WSDL, so a short line shows as a `Warning` notice on `GetCustomerOrder` and `InitCustomerOrder` (requisition parts not received) and as `NoticeSummary` in the summaries. The workshop job card prints a Code 128 barcode with the contract number.
- **`AddCustomerOrderArticleLineItem`** is refused (type 2, "Teile im Werkstattauftrag hinzufügen"). Adding parts to a workshop order needs a job and may need an estimate approval, which the request cannot carry.
- **No decrease from the scanner.** A lower `ActualQuantity` is refused (type 2, "Rückgabe über Reservierung freigeben"). The only existing return path is reservation release, which returns the whole staged quantity, cancels the reservation and has its own permission (`parts.reservation.release`). A partial un-stage service is a later ticket.

**Not in this ADR.** Starting a counter sale on the scanner (`GetCustomer`, `CreateCustomerOrder`) needs a scannable customer number, which `Customer` does not have. It can follow once customers get numbers.

### 11. Configuration UI and docs

- **Settings → Integrations → Scanner (autoscan).**
  - Enable the integration and its modules.
  - Generate or rotate the access key and `AuthenticationToken`, shown once.
  - Register installations and map their storage locations to a site and optional warehouse, with an optional receiving bin per mapping.
  - Link autoscan users to staff, view the request log, and review the "Mögliche Doppelbuchungen" list (section 7).
  - Setup and legal hints (data processing agreement, section 2) go into `InfoHint`, as `agents.md` requires.
- **Inventory → Inventuren.** Create, open, follow progress per counter, review differences with the count trail, complete, post and cancel counts.
- **Inventory list.** New "Umlagern" action; default bin column.
- **Sales order.** Picked quantity per line, "Bereitgelegt" / "Alles bereitgelegt" and "Kommissionierung zurücksetzen".
- **Stock transfer (amended AS-6a).** Card "Scanner-Code" (`T:` Code 128 barcode), picked quantity per line and "Kommissionierung zurücksetzen", plus browser-printable A4 slip ("Begleitschein drucken", redacting source bins for destination-only callers).
- **`docs-site`.** Page `integrations/autoscan.mdx` with the endpoint URL, the auth pair, the recommended `Settings-dmsendpoints.JSON` values (including `BranchOrder` in `CustomerOrderTaskTypes`, `ArticleAcceptingConfiguration` flags and `PrintingTarget = "ClientOnly"` since SOAP `Create*PrintJob` stays out of scope) and the per-module flags.

### 12. Testing

- **Contract tests.** Request and response fixtures generated from the published WSDL examples (`GetHealth`, `GetArticles` and others) and stored under `test/fixtures/autoscan/`. A CI test parses our responses against the WSDL types and checks that every field the docs mark mandatory is present.
- **E2E per module.** Each module gets an e2e spec against Postgres: auth matrix (secrets, installation, user link), site and warehouse mapping, permission denial, and the business-error codes.
- **Concurrency.** Parallel identical accepting scans both post. A scanner issue and a web pick on the same workshop line never double-issue. A scanner bin move and a web pick do not deadlock.
- **Ledger tests.** Bin moves and receipt reversals keep the ledger invariant (`verifyLedgerIntegrity`). Count posting writes the expected deltas when stock moves during a count. Sales picks keep `reconcileStock` green through pick, invoice (including an invoice whose draft items were lowered, which releases the rest) and release.

### 13. Delivery plan

Each phase ships on its own, behind the integration's module flags.

| Phase                  | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0 Prerequisites**   | Receipt General Bin resolved per receipt site (bug fix); `trust proxy` hop count verified and limited per ingress path; API cold start measured, `--min-instances 1` if needed.                                                                                                                                                                                                                                                                                                                            |
| **P1 Foundation**      | `ScannerIntegration`, `ScannerInstallation`, `ScannerUserLink`, request log, guard, SOAP adapter, error mapping, `GetHealth`, explicit site context for both site services (including `listAuthorizedSiteIds`), ledger `created_by_user_id` from the principal, settings UI. Article and storage info. Bin-to-bin and warehouse-to-warehouse `TransferArticle`, default bin per warehouse, "Umlagern" in the web app. `ScannerWrite` and the "Mögliche Doppelbuchungen" list for delta writes (section 7). |
| **P2 Accepting**       | Accepting operations with default-bin receipt, `ScannerReceipt`, receipt reversal with valuation, write serialisation, duplicate hints in line and container fields, and the acceptance check on a real scanner. Opt-in receiving bin with put-away.                                                                                                                                                                                                                                                       |
| **P3 Inventory**       | `InventoryCount` with entries, web UI, scanner operations, review and posting on the count date or today.                                                                                                                                                                                                                                                                                                                                                                                                 |
| **P4 Tyre depot**      | Tyre set number and QR tag, `SCANNER` measurement source and per-wheel damages (migration), depot order operations.                                                                                                                                                                                                                                                                                                                                                                                        |
| **P5 Customer orders** | Workshop orders first (`ServiceOrder`). Then sales orders (`PartSalesOrder`): diff-based item update, pick location, `SalesOrderItemPick`, reservation invariant, invoice change and release.                                                                                                                                                                                                                                                                                                              |
| **P6 Branch supply**   | `BranchOrder` picking onto `KOM` (`StockTransferLinePick`) with auto-ship on full `FinishCustomerOrder`, shipped-transfer accepting and `WE` put-away, PO over-deliveries and costed unordered catalog articles, `ClientOnly` scanner printing + web `T:` barcode and printable slip. Spec & `AS-6b-1`..`AS-6b-5` cut in [scanner-branch-supply.md](../02-Feature-Specs/Inventory/scanner-branch-supply.md).                                                                                               |

### 14. Home-screen tasks and tyre hotel picking lists

- **Discovery follows the vendor contract.** The app requests tasks from the autoscan Service. The Service calls ACP's module summary operations over the existing inbound SOAP endpoint. Use those read operations as current views of eligible work. Keep ACP's document and event records as the source of truth. A separate task store, ACP task endpoint or scheduled push would duplicate eligibility and could leave stale tasks after a document changes.
- **Existing modules.** Enable discovery for goods receipt (`New`), put-away, stocktaking, `ServiceOrder` and `PartSalesOrder`. Preserve the existing `Edited` receipt list in the receiving workflow. Implement the missing `GetArticleStoringContainerSummaries` under `ARTICLE_STORING` with `purchase.order.read`. Use the same scoped container identity and receiving lines for summary, detail and mutation. Verify the three existing summary operations with the autoscan Service and Android client. Branch supply remains in phase P6.
- **Tyre picking.** Use `GetPickingListSummaries(Type=DepotOrder)` and `GetPickingLists` behind `DEPOT_ORDER` with `tyre.set.read`. Derive distinct lists for today and the next working day in the site's timezone, per scoped tyre warehouse, from booked orders and explicitly assigned outgoing sets. A season or vehicle match can suggest a set in ACP. It cannot authorize checkout. Reuse the tyre preparation calendar and shared eligibility rules where they match. Persist an explicit outgoing assignment when needed. The date comes from the appointment, so an open assignment follows a rescheduled order.
- **Checkout belongs to the scan.** `PickLineItem` requires `tyre.set.check_out` and writes one order-linked tyre `CHECK_OUT` event for the assigned set. Revalidate list membership and source scope with the checkout transaction. Associating the event with the assignment makes retries and concurrent scans safe. `InitPickingList` and `FinishPickingList` support the client flow without booking tyre movements. A prepared tick alone would leave an already removed set recorded as occupying its bin and require a second checkout step. The workshop order uses the checkout event to continue the existing wheel-change workflow with the incoming set.
- **Access and rollout.** Carry the current authenticated installation, linked user, site membership and warehouse mapping into all discovery and picking calls. Configure autoscan task flags by category. Release warehouse discovery independently, then enable `DepotOrder` picking after real-client acceptance verifies barcode matching, permissions, retry behaviour and the ACP handoff. See the [feature spec and issue cut](../02-Feature-Specs/Inventory/scanner-task-lists.md).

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
  - An always-on API instance, if the cold-start measurement requires it, costs money.
- **Risks.**
  - Delta writes without a request id can double-post when a user resubmits after a timeout (autoscan itself does not retry). Serialisation, totals in the returned lines, duplicate hints in line and container fields, and the back-office list of likely duplicates make it visible and correctable, not impossible. A duplicate transfer is visible only in that list. Exact dedupe needs a per-write id in a future contract version.
  - Contract drift: autoscan's changelog is long. We pin the contract version we test against and watch the changelog.

## Review resolutions

Discussed on 2026-12-05 (architecture review of the first draft) and accepted with this ADR.

1. **Location to location** means another warehouse or stock area in the same site: a plain bin move (section 6). Moves to another site are refused on the scanner; branch supply comes in P6 through the transfer's own pick and receive steps.
2. **Count posting** is always back-office review, with the count date or today as posting date (AUT-4893), a recount trail and per-counter finish (section 8). No auto-posting on scanner finish.
3. **Receiving** books to the article's default bin. A receiving bin with put-away is opt-in per site and is a sellable `bin` (section 7).
4. **Hosting**: the pilot dealers use the autoscan cloud Service. It does not change the design, but makes the AVV mandatory. The secrets are the control, installations are bound to their storage locations, and an IP allowlist is optional after the proxy fix (section 2).
5. **Write retries**: autoscan does not retry; duplicates come only from user resubmission after a timeout. No time-window dedupe. Writes are serialised, responses carry totals, likely duplicates are flagged, and cold starts are measured and kept below autoscan's timeout (sections 1 and 7).
6. **Customer order types**: `ServiceOrder` first, then `PartSalesOrder` with a pick location instead of a tote (section 10). Workshop parts can be issued from both the scanner and the web pick drawer.

## Answers from autoscan (2026-12-05)

1. **Retry after a timeout.** None. The Service sends a write once and reports a timeout if the DMS does not answer in time. The DMS may already have committed the write, so a user resubmission can duplicate it (sections 1 and 7).
2. **Request id.** The contract has no per-write idempotency key. Exact dedupe would need a unique id per logical write, reused on resubmission (section 7).
3. **Hosting.** Both cloud and on-premises deployments are supported; the pilot dealers use the **cloud** Service (confirmed 2026-12-05). The AVV is mandatory and the IP allowlist can use autoscan's egress ranges (section 2).
4. **Endpoint path.** The Service calls the full configured URL including its path, so `/api/integrations/autoscan/soap` works (section 1).

5. **Messages on success.** The scanner does not show `DisplayMessage` when `StatusCode` is `0`; it shows its own success screen. Totals and duplicate hints therefore travel only in line and container fields, and a likely duplicate transfer is visible only in the back-office list (section 7).
