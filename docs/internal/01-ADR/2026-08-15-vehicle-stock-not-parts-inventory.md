---
title: "ADR-0016: Vehicle Stock Is a Parallel Ledger Domain"
date: "2026-08-15"
status: proposed
deciders: "Product Owner, Engineering Team"
linear-project: "https://linear.app/auto-core-platform/project/used-vehicle-trading-85bd7ec3553f"
linear-milestone: "M1 Used buy-stock-sell"
tags:
  - adr
  - vehicle
  - inventory
  - ledger
  - tax
  - sales
  - purchase
---

# ADR-0016: Vehicle Stock Is a Parallel Ledger Domain

## Status

**Proposed** — 2026-08-15

## Context

Auto Core Platform today treats `Vehicle` as a CRM/workshop identity (VIN, plate, fitment) and treats inventory as **fungible parts** (`CatalogItem` + `InventoryStock` + `InventoryTransaction`, ADR-0002). Purchase orders require a `vendor_id` and `catalog_item_id`. Sales orders optionally reference a vehicle as *the car the parts are for*, not as merchandise.

The product now needs to **buy used vehicles, hold them as VIN stock, capitalize workshop prep cost, and sell them with Differenzbesteuerung (UStG §24 margin scheme)**. Sellers may be vendors or private customers.

Incadea DMS (BC14) treats vehicles as a **parallel inventory domain**: VIN master + stock book + vehicle journal/ledger, with New/Used/Demo statuses, differential tax, and trade-in as a linked purchase. Modeling cars as `CatalogItem` quantity 1 would break VIN uniqueness, margin VAT, private-seller acquisition, and workshop cost capitalization.

Product sequence (only **A** is in scope for implementation now):

| Phase | Capability |
|-------|------------|
| **A (now)** | Used vehicles: buy → VIN stock → workshop prep cost → sell with margin VAT |
| **B** | Trade-in: customer car as (part) payment, into used stock |
| **C** | New vehicles from vendor/importer, standard VAT |
| **D** | Demo / company cars: own use, then sell |

## Decision Drivers

* VIN is a unique physical unit, not a SKU quantity.
* Used-car VAT in Austria is margin scheme, not 20% on the full selling price.
* Private individuals sell cars; parts procurement cannot express a customer as seller.
* Workshop prep on own stock must increase vehicle cost, not raise a customer invoice.
* After sale, the same VIN must become the buyer’s service vehicle without duplicating the row.
* B/C/D must be addable without renaming the domain or introducing a second car table.

## Decision

Vehicles for sale are **not parts**. We extend the existing `Vehicle` row as the **VIN master** and add a **vehicle ledger** plus dedicated purchase/sale documents. Parts inventory (ADR-0002) is unchanged.

### 1. One VIN master

`Vehicle` remains the single physical-car entity (tenant-scoped unique VIN). It gains an inventory axis and an operations axis:

| Field | A (now) | Reserved |
|-------|---------|----------|
| `inventory_role` | `CUSTOMER`, `USED` | `NEW` (C), `DEMO` (D) |
| `stock_status` | `ON_ORDER`, `IN_STOCK`, `RESERVED`, `IN_PREP`, `SOLD` (null when `CUSTOMER`) | dealer hold/allocation later |
| `tax_scheme` | `MARGIN` | `STANDARD` (C, some D) |

v1 APIs **only write** `USED` + `MARGIN`. Enum values for C/D exist so later phases do not break the contract.

On purchase, if the VIN already exists (former customer car), **reuse** the row and flip `inventory_role` to `USED`. Never insert a second vehicle for the same tenant+VIN.

### 2. Vehicle ledger, not `InventoryTransaction`

`VehicleLedgerEntry` is an append-only, tenant-scoped cost/movement ledger (sibling of ADR-0002, not a new `TransactionType` on parts).

Entry types: `PURCHASE`, `WORKSHOP_COST`, `ADJUSTMENT`, `SALE`.

**Cost basis** (named, testable function): sum of `PURCHASE` + `WORKSHOP_COST` + `ADJUSTMENT` until sale. It is used for gross profit and reports only. Margin VAT uses the **purchase price for tax** (`PURCHASE` rows only): workshop and external costs never reduce it (amendment 2026-12-20, AUT-3568).

Fiscal lock date (ADR-0003) applies to ledger posting dates. Direct mutation of a cached cost field without a ledger row is forbidden.

### 3. Dedicated purchase and sale documents

**Do not** add vehicle lines to `PurchaseOrder` or sell stock through `SalesOrder`.

- `VehiclePurchase`: `seller_type` `VENDOR` | `CUSTOMER`; `vendor_id` xor `customer_id`; `acquisition_kind` `DIRECT` | `TRADE_IN` (A always `DIRECT`; B uses `TRADE_IN`).
- `VehicleSale`: one stock VIN + buyer; nullable `trade_in_purchase_id` for B (unpopulated in A).
- Sequential numbering via `FinanceSettings` (`VP-2026-`, `VS-2026-`), singleton-guarded (ADR-0009).

`SalesOrder.vehicle_id` continues to mean “parts sold for this car.”

### 4. Invoice reuse with a tax mode

`VehicleSale` finalization creates the existing `Invoice` (ADR-0004 snapshots, ADR-0009 numbering, ADR-0003 lock date). New parent: `invoice.vehicle_sale_id` (unique, same pattern as `sales_order_id` / `workshop_order_id`).

`Invoice.tax_mode`: `STANDARD` (default, existing invoices) | `MARGIN_SCHEME`.

A uses `MARGIN_SCHEME`: VAT = `(sale_price - purchase_price) * tax_rate / (100 + tax_rate)` when margin > 0, else 0 (gross-margin method, per vehicle, no netting across vehicles). PDF must state Differenzbesteuerung. C will use `STANDARD` on the same invoice path.

### 5. Workshop prep on stock

`WorkshopOrder.purpose`: `CUSTOMER_REPAIR` (default) | `STOCK_PREP`.

`STOCK_PREP`: `customer_id` optional; **must not** create a customer invoice. On complete, post parts + internal labor cost as `WORKSHOP_COST`. `stock_status` is `IN_PREP` while open, then `IN_STOCK`. Do not invent a fake house customer.

### 6. Location

Add `LocationType.vehicle_lot` on `StorageLocation`. Stock vehicles optionally reference `location_id`. Do not store cars in `InventoryStock`.

**Architectural components affected:** Vehicle, Purchase (new module, not parts PO), Sales/Invoice, Workshop, Finance settings/numbering, StorageLocation, real-time entity map, deletion policy.

**Interface changes:** New `/api/vehicle-purchases`, `/api/vehicle-sales`, `/api/vehicle-stock` routes; Invoice DTO gains `tax_mode` and `vehicle_sale_id`; WorkshopOrder DTO gains `purpose` and optional `customer_id`; OpenAPI regeneration required.

## Consequences

### Positive

- VIN uniqueness, service history, and stock share one identity.
- Parts ledger invariants stay intact.
- Margin tax and private-seller purchase are first-class.
- B/C/D can attach to the same documents and enums.

### Negative

- A second ledger and two new document types to operate and test.
- Invoice now has a fourth parent path (`VehicleSale`), so ADR-0004 mapping grows.
- Workshop `customer_id` is no longer universally required.

### Neutral

- Incadea cost portions, option configurator, OEM allocation, and consignment remain deferred.
- `ADJUSTMENT` exists so write-down journals can land later without a new entry-type debate.

## Implementation Strategy

### Blast Radius

**Impact Scope:** Wrong tax math or selling a VIN twice is a fiscal/legal defect. Reversal is a new migration plus data repair, not a config flag.

**Affected Components:**

- `apps/core-api` Vehicle, new `vehicle-stock` module, Workshop, Invoices, Prisma schema
- `apps/core-web` stock list/purchase/sale pages, StatusBadge, query keys, nav
- Invoice PDF renderer

**User Impact:** New Vehicle Trading UI. Existing parts/workshop/CRM vehicle list remains for customer cars.

**Risk Mitigation:**

- TDD e2e per vertical slice before UI.
- Atomic `updateMany` guards on purchase receive, sale finalize, and stock_status (ADR-0011).
- Tenant `tenant_id` on every query (ADR-0013).
- Isolate margin math in one function with unit tests.

### Reversibility

**Reversibility Level:** Medium (schema additive; selling/invoicing is not casually undone).

**Rollback Feasibility:** Unused tables can be dropped if no posted documents exist. Posted invoices cannot be deleted (ADR-0005).

## Alternatives Considered

| Option | Pros | Cons |
|--------|------|------|
| A — Vehicles as `CatalogItem` qty 1 | Reuses PO/SO/invoice | Fights ADR-0002; no VIN unit; no margin VAT; private seller does not fit Vendor PO |
| B — Separate vehicle invoice engine | Clean isolation | Duplicates numbering, PDF, lock date, snapshots |
| C — VIN master + vehicle ledger; reuse Invoice (this ADR) | Matches Incadea; reuses fiscal stack; extends existing Vehicle | Two ledgers; workshop customer optional |

## Validation

- Purchase from vendor and from private customer both create one `USED` vehicle and one `PURCHASE` ledger row.
- Duplicate VIN on purchase reuses the existing vehicle.
- `STOCK_PREP` completion does not create an `Invoice`; it posts `WORKSHOP_COST`.
- Sale finalize computes margin VAT from the purchase price, writes `SALE`, sets `inventory_role = CUSTOMER` and `customer_id = buyer`.
- Parts `InventoryStock` is never written for a vehicle VIN.

## Pragmatic Enforcer Analysis

Pragmatic mode is **enabled** (balanced).

| Score | Value | Notes |
|-------|-------|-------|
| Current need | 9/10 | A cannot ship on parts inventory |
| Future need | 8/10 | B/C/D are an explicit product sequence |
| Cost of waiting | High | A wrong model would force a rewrite |
| Added complexity | 7/10 | New ledger + documents + tax mode |
| Ratio | ~1.3 | Under 1.5 target if B/C/D **APIs/UI are not built now** |

**Simpler alternative rejected:** Catalog-item cars. **Simplification accepted:** one cost pool (no Incadea portions); simple `reserved_for_customer_id`; enum hooks for B/C/D without flows.

**Recommendation:** Approve with simplifications (A only; unused enum/FK hooks allowed; no trade-in/new/demo UI).

## References

- Feature Spec: `docs/internal/02-Feature-Specs/Vehicle/vehicle-stock-trading.md`
- ADR-0002: Ledger-Based Inventory (parts — do not extend for VINs)
- ADR-0003: Fiscal Lock Date
- ADR-0004: Invoice Snapshotting (amended: `VehicleSale` is a valid invoice parent)
- ADR-0005: Deletion Policy
- ADR-0009: Sequential Document Numbering
- ADR-0011: Atomic Status Transition Guards
- ADR-0013: Row-Level Multi-Tenancy
- Incadea DMS symbols: `C:\Git\autoscan\autoscan-incadea.dms-n721\symbols` (Vehicle 5025400, Vehicle Ledger Entry 5025405, Sales Trade-In 5025442)

---

## Amendment (2026-12-26, AUT-4549): extras invoice of a margin sale

A margin sale with accessories or services can have a second invoice with standard VAT. It is linked by `extras_vehicle_sale_id`, not by `vehicle_sale_id`, which stays the link of the car invoice. Both are issued in one transaction. Rules: [vehicle sale lines](../02-Feature-Specs/Vehicle/vehicle-sale-lines.md#extras-invoice-of-a-margin-sale). Not implemented yet.

## Amendment (2026-10-03, AUT-358)

Earlier sections refer to margin-scheme VAT using **“UStG §24”** in an Austria-centric shorthand. For **country-specific statutory citations on invoices**:

- **Germany (DE):** used-vehicle margin scheme is **§ 25a UStG** (not § 24 UStG, which is the agricultural flat-rate scheme in DE).
- **Austria (AT):** margin scheme remains **§ 24 UStG 1994**.

The original ADR sentences above are retained as historical context; product PDF/API wording follows the country-specific lines in `vehicle-stock-trading.md` and `margin-scheme-legal-notes.ts`.

---

## Amendment (2026-12-20, AUT-3568): margin VAT on the purchase price

- **Tax decision:** costs never reduce the margin VAT, in AT (§ 24 Abs 4 and 6 UStG 1994) and DE (§ 25a Abs 3 dUStG). Own research, not reviewed by a tax advisor.
- **Rate:** from the country of the selling legal entity: AT 20 %, DE 19 %.
- **Two values:** `VehicleSale.purchase_price_snapshot` (tax) and `cost_basis_snapshot` (gross profit). A take-back books them back as a `PURCHASE` row and an `ADJUSTMENT` row. Older combined take-back rows resolve the purchase price from the reversed sale's cycle.
- **No purchase price recorded:** finalize is refused (`VEHICLE_SALE_PURCHASE_PRICE_MISSING`); never calculated with 0.
- **Profile:** `vehicle-margin-v2`. Documents under `vehicle-margin-v1` are never changed. `GET /api/vehicle-stock/reports/margin-vat-corrections` lists the affected sales (CSV in the reports page); the business reports the correction to the tax office.

---

## Amendment (2026-12-24, AUT-4384): opening balance for cars already in stock

**Status: accepted** (Product Owner, 2026-12-25). No code ships with this amendment.

A dealer who moves to ACP already has cars in stock. The normal purchase is not suitable for them: the receipt date would be today, the days in stock would start at zero, and the value is already in the books.

1. **An opening car is a `VehiclePurchase` with `acquisition_kind = OPENING_BALANCE`** (new enum value). Sale, days in stock, tax scheme and gross profit then work without special cases.
2. **Dates and costs are the real ones.** `received_at` is the original receipt date. The purchase price is one `PURCHASE` row. Each later cost is its own `ADJUSTMENT` row with its category and date. Depreciation and bonuses are such rows with a negative amount and need two new cost categories. None of them is ever added to or taken from the purchase price, because only the purchase price counts for the margin VAT (AUT-3568).
3. **The purchase price has the same meaning as in a normal purchase:** with shown VAT it is the gross amount of the seller's invoice (exception for another VAT rate: see the spec), otherwise the amount paid. ACP takes the input VAT out itself.
4. **The tax basis is required** (`VehiclePurchase.tax_basis`, AUT-3579). A missing value is an error for the row, never a silent default.
5. **The intake rules stay:** dealer stock has no owner, and the car stands on a vehicle lot of its site.
6. **Never in the accounting export.** Purchases are not exported today. Any future export of purchases or vehicle costs must leave out opening purchases and their rows, recognised by the enum value, not by an empty "exported at" field, which a later job could fill.
7. **A car without a purchase price needs a physical check** before the import: it may be a new car without an invoice, or an old record of a car that is gone.
8. **No batch undo in the first version.** The import engine blocks undo for financial imports on purpose. A wrong car is cancelled one by one while it has no later activity; mistakes in the file are found in the rehearsal.
9. **Order:** customers, vendors and vehicles first, then opening stock, then its costs.

**Open source first** (read 2026-12-24, nothing installed): no mature open source dealer system with an opening import for stock cars was found. [AutoDS](https://github.com/agilasoftph/autods) (MIT, for ERPNext) marks opening cost rows and does not post them; [ERPNext](https://github.com/frappe/erpnext) (GPL-3.0) refuses an opening row when the item already has movements; [Dealer AI](https://github.com/clwest/dealer-ai) (MIT) has a repeatable CSV import with a dry run. These ideas are used, no code is copied. ACP has the import engine, dry run and external IDs already. **Result: build two handlers in the existing import.**

| Alternative | Reason rejected |
|---|---|
| Ledger row without a purchase | Sale and tax need the purchase; every report would need a second path |
| Normal purchase, typed by hand | Wrong dates, too slow for hundreds of cars |
| Boolean `is_opening` next to `acquisition_kind` | Two fields that can contradict each other |

Details: [spec section "Opening balance"](../02-Feature-Specs/Vehicle/vehicle-stock-trading.md#opening-balance-for-cars-already-in-stock-aut-4384).

---

## Amendment (2026-12-25, AUT-4544): the vehicle order is a document before purchase and sale

A car is ordered months before it has a VIN. `VehicleOrder` (table `vehicle_orders`) records this as an own document **before** `VehiclePurchase` and `VehicleSale`.

- It creates **no `Vehicle` row and no ledger row**, so it never counts in the stock value or the days in stock.
- One order is one car. The later slices create the normal purchase (and for a customer order the normal sale) from it; the order does not replace either.
- Its numbers come from `FinanceSettings` (`VO-2026-`).

Details: [vehicle order spec](../02-Feature-Specs/Vehicle/vehicle-order.md).

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | [Used Vehicle Trading](https://linear.app/auto-core-platform/project/used-vehicle-trading-85bd7ec3553f) |
| Milestone | M1 Used buy-stock-sell |
| Issues | AUT-119, AUT-120, AUT-121, AUT-122, AUT-123, AUT-124, AUT-125, AUT-126 |
