---
title: "Vehicle Stock Trading (Used Cars)"
date: "2026-08-15"
module: "Vehicle"
status: draft
linear-project: "https://linear.app/auto-core-platform/project/used-vehicle-trading-85bd7ec3553f"
linear-milestone: "M1 Used buy-stock-sell"
tags:
  - feature-spec
  - vehicle
  - inventory
  - purchase
  - sales
  - tax
---

# Vehicle Stock Trading (Used Cars)

## Summary

> Phase A lets a dealer **buy a used vehicle** (from a vendor or a private customer), **hold it as VIN stock**, run **workshop prep whose cost attaches to the vehicle**, and **sell it** on an existing tax invoice using **Differenzbesteuerung** (VAT on the margin). Vehicles are not catalog parts. The existing `Vehicle` row is the VIN master (ADR-0016). Trade-in (B), new cars (C), and demo/company cars (D) are extension hooks only — no UI or APIs for those flows in this spec.

---

## User Stories

- As a **dealer**, I want to **purchase a used car from a vendor or a private person** so that **it appears in VIN stock at that cost**.
- As a **dealer**, I want to **see all cars I own for sale** (VIN, plate, status, cost, location) so that **I know what I can sell**.
- As a **service advisor**, I want to **open a stock-prep workshop order on a stock car** so that **repairs and TÜV are done before sale and the cost is capitalized**.
- As a **dealer**, I want to **reserve a stock car for a customer** so that **nobody else sells that VIN**.
- As a **dealer**, I want to **sell a stock car and issue an invoice with Differenzbesteuerung** so that **VAT is only due on the profit**.
- As a **service advisor**, I want the **sold car to become the buyer’s vehicle** so that **future workshop orders use the same VIN history**.

---

## Database Impact

### New enums

```prisma
enum VehicleInventoryRole {
  CUSTOMER
  USED
  NEW    // C — do not write in A
  DEMO   // D — do not write in A
}

enum VehicleStockStatus {
  ON_ORDER
  IN_STOCK
  RESERVED
  IN_PREP
  SOLD
}

enum VehicleTaxScheme {
  MARGIN
  STANDARD // C — do not write in A
}

enum VehiclePurchaseSellerType {
  VENDOR
  CUSTOMER
}

enum VehicleAcquisitionKind {
  DIRECT
  TRADE_IN // B — do not write in A
}

enum VehiclePurchaseStatus {
  DRAFT
  RECEIVED
  CANCELLED
}

enum VehicleSaleStatus {
  DRAFT
  INVOICED
  CANCELLED
}

enum VehicleLedgerEntryType {
  PURCHASE
  WORKSHOP_COST
  ADJUSTMENT
  SALE
}

enum InvoiceTaxMode {
  STANDARD
  MARGIN_SCHEME
}

enum WorkshopOrderPurpose {
  CUSTOMER_REPAIR
  STOCK_PREP
}
```

Add `vehicle_lot` to `LocationType`.

### Modified tables

| Table | Change | Migration Required? |
|-------|--------|---------------------|
| `vehicles` | Add `inventory_role` (default `CUSTOMER`), `stock_status`, `tax_scheme`, `mileage`, `color`, `key_number`, `registration_certificate_no`, `location_id`, `reserved_for_customer_id` | Yes |
| `workshop_orders` | Add `purpose` (default `CUSTOMER_REPAIR`); `customer_id` nullable | Yes |
| `invoices` | Add `tax_mode` (default `STANDARD`), `vehicle_sale_id` unique per tenant | Yes |
| `finance_settings` | Add `next_vehicle_purchase_number`, `vehicle_purchase_prefix` (`VP-2026-`), `next_vehicle_sale_number`, `vehicle_sale_prefix` (`VS-2026-`) | Yes |
| `storage_locations` | New type value `vehicle_lot` only | Yes (enum) |

### New tables

#### `vehicle_purchases`

| Column | Type | Nullable | Notes |
|--------|------|----------|-------|
| `id` | UUID | No | PK |
| `tenant_id` | String | No | Tenant isolation |
| `purchase_number` | String | No | Unique per tenant; assigned on create |
| `status` | VehiclePurchaseStatus | No | Default `DRAFT` |
| `seller_type` | VehiclePurchaseSellerType | No | |
| `vendor_id` | UUID | Yes | Required if `VENDOR` |
| `customer_id` | UUID | Yes | Required if `CUSTOMER` |
| `acquisition_kind` | VehicleAcquisitionKind | No | A: always `DIRECT` |
| `vehicle_id` | UUID | Yes | Set on receive (created or reused) |
| `vin` | String | No | 17-char VIN, stored uppercase |
| `make` / `model` / `year` | String/String/Int | No | Snapshot for receive |
| `engine_code` / `plate` / `color` | String | Yes | |
| `mileage` | Int | Yes | |
| `key_number` | String | Yes | |
| `registration_certificate_no` | String | Yes | |
| `purchase_price` | Decimal(12,2) | No | Gross cost basis seed |
| `location_id` | UUID | Yes | `vehicle_lot` |
| `received_at` | DateTime | Yes | |

#### `vehicle_sales`

| Column | Type | Nullable | Notes |
|--------|------|----------|-------|
| `id` | UUID | No | PK |
| `tenant_id` | String | No | |
| `sale_number` | String | No | Unique per tenant |
| `status` | VehicleSaleStatus | No | Default `DRAFT` |
| `vehicle_id` | UUID | No | Must be `USED` and sellable |
| `customer_id` | UUID | No | Buyer |
| `sale_price` | Decimal(12,2) | No | Gross selling price |
| `cost_basis_snapshot` | Decimal(12,2) | Yes | Frozen at finalize |
| `margin_vat_snapshot` | Decimal(12,2) | Yes | Frozen at finalize |
| `trade_in_purchase_id` | UUID | Yes | B only; null in A |
| `invoice_id` | UUID | Yes | Set on finalize |

#### `vehicle_ledger_entries`

| Column | Type | Nullable | Notes |
|--------|------|----------|-------|
| `id` | UUID | No | PK |
| `tenant_id` | String | No | |
| `vehicle_id` | UUID | No | |
| `entry_type` | VehicleLedgerEntryType | No | |
| `amount` | Decimal(12,2) | No | Signed: costs positive, `SALE` negative (sale price) or 0 if SALE is informational — **use positive cost amounts for PURCHASE/WORKSHOP_COST/ADJUSTMENT; SALE stores sale_price as negative** |
| `posting_date` | DateTime | No | Lock-date checked |
| `vehicle_purchase_id` | UUID | Yes | |
| `vehicle_sale_id` | UUID | Yes | |
| `workshop_order_id` | UUID | Yes | |
| `notes` | String | Yes | |

Never update or delete ledger rows. No cached `vehicle.cost` without deriving from SUM of ledger (optional eager cache is allowed only if updated in the same transaction as the insert, same rule as ADR-0002).

### Deletion Policy Impact

See `docs/deletion-policy.md`. New entities:

| Entity | Strategy |
|--------|----------|
| `VehiclePurchase` | Draft-only delete if not `RECEIVED` and no ledger rows |
| `VehicleSale` | Draft-only delete if not `INVOICED` and no invoice |
| `VehicleLedgerEntry` | Forbidden (immutable) |

`Vehicle` delete remains blocked if any workshop/sales/invoice **or** any vehicle purchase/sale/ledger exists.

---

## API Contract Changes

All routes under `/api`, tenant from context. Query-key factory on the frontend (e.g. `vehicleStockKeys`).

### New Endpoints

| Method | Route | Request Body | Response | Auth |
|--------|-------|-------------|----------|------|
| GET | `/vehicle-stock` | query: `search`, `stock_status`, `page`, `limit` | `{ data, meta }` of stock vehicles (`inventory_role` in `USED`/`NEW`/`DEMO`; A data is `USED` only) | session |
| GET | `/vehicle-stock/:vehicleId` | — | Vehicle + ledger + open workshop + purchase/sale links | session |
| PATCH | `/vehicle-stock/:vehicleId` | `location_id`, `reserved_for_customer_id` (null to unreserve), mileage/color/keys/papers | Vehicle | session |
| POST | `/vehicle-purchases` | see DTO below | VehiclePurchase `DRAFT` | session |
| GET | `/vehicle-purchases` | `search`, `page`, `limit` | `{ data, meta }` | session |
| GET | `/vehicle-purchases/:id` | — | VehiclePurchase | session |
| POST | `/vehicle-purchases/:id/receive` | — | VehiclePurchase `RECEIVED` + Vehicle + ledger | session |
| POST | `/vehicle-purchases/:id/cancel` | — | `CANCELLED` if `DRAFT` | session |
| POST | `/vehicle-sales` | `vehicle_id`, `customer_id`, `sale_price` | VehicleSale `DRAFT` | session |
| GET | `/vehicle-sales/:id` | — | VehicleSale + cost basis preview | session |
| POST | `/vehicle-sales/:id/finalize` | — | VehicleSale `INVOICED` + Invoice | session |

### CreateVehiclePurchaseDto

```ts
{
  seller_type: 'VENDOR' | 'CUSTOMER'
  vendor_id?: string  // required if VENDOR
  customer_id?: string // required if CUSTOMER
  vin: string
  make: string
  model: string
  year: number
  engine_code?: string
  plate?: string
  color?: string
  mileage?: number
  key_number?: string
  registration_certificate_no?: string
  purchase_price: number // > 0
  location_id?: string
}
```

Reject `acquisition_kind` other than `DIRECT` in A (do not even accept the field, default in DB).

### Receive behavior

Inside `prisma.$transaction`:

1. Guard `updateMany` where `id` + `status: DRAFT`.
2. Find `Vehicle` by `tenant_id` + VIN (uppercase). If exists, require it is not currently `USED` with `stock_status` in `ON_ORDER|IN_STOCK|RESERVED|IN_PREP` (cannot double-stock). Reuse row. If missing, create.
3. Set `inventory_role=USED`, `stock_status=IN_STOCK`, `tax_scheme=MARGIN`, copy identity fields, `customer_id=null` (dealer-owned).
4. Insert ledger `PURCHASE` with `amount = purchase_price`.
5. Set purchase `vehicle_id`, `received_at`, `status=RECEIVED`.

### Finalize sale behavior

1. Guard vehicle `USED` and `stock_status` in `IN_STOCK|RESERVED`. If `RESERVED`, `reserved_for_customer_id` must equal buyer (or allow override only if unset).
2. Reject if an open `STOCK_PREP` workshop order exists for the VIN.
3. `cost_basis = sumLedger(vehicleId)` (PURCHASE + WORKSHOP_COST + ADJUSTMENT).
4. `marginVat = marginVatGross(sale_price, purchase_price, tax_rate)` (AUT-3568). `purchase_price` is the `PURCHASE` rows of the stock cycle only; `tax_rate` is 20 for an AT selling legal entity and 19 for a DE one. Without a purchase price the finalize is refused (422 `VEHICLE_SALE_PURCHASE_PRICE_MISSING`).
5. Create `Invoice` `DRAFT` then transition to `FINALIZED` per existing invoice service (number, snapshot, lock date): `tax_mode=MARGIN_SCHEME`, `vehicle_id`, `customer_id`, `vehicle_sale_id`. One `InvoiceItem`: description `{year} {make} {model} VIN {vin}`, `quantity=1`, `unit_price=sale_price`, `tax_rate` as in step 4, `line_total=sale_price`, snapshot `revenue_group_name` (use a dedicated revenue group name string `"Vehicle used (margin)"` or existing group if present).
6. `total_gross = sale_price`, `total_tax = marginVat`, `total_net = sale_price - marginVat`.
7. Ledger `SALE` amount `-(sale_price)` (or 0 + notes — **must be consistent**; prefer recording sale price as negative amount).
8. Vehicle: `stock_status=SOLD`, then `inventory_role=CUSTOMER`, `customer_id=buyer`, `reserved_for_customer_id=null`, `stock_status=null`.
9. Guard sale `DRAFT` → `INVOICED` with `updateMany`.

### Cost basis and margin VAT (single module)

`apps/core-api/src/vehicle-stock/vehicle-cost.ts`:

```ts
export function costBasis(entries: { entry_type: string; amount: Prisma.Decimal }[]): Prisma.Decimal
export function marginVatGross(salePrice: Prisma.Decimal, purchasePrice: Prisma.Decimal, taxRatePercent: Prisma.Decimal): Prisma.Decimal
// VAT = max(sale - purchase price, 0) * rate / (100 + rate), rounded to 2 decimals (same rounding as invoices)
```

### Modified Endpoints

| Method | Route | Change |
|--------|-------|--------|
| Workshop create | existing workshop create | Accept `purpose`. If `STOCK_PREP`, `customer_id` optional; vehicle must be `USED` in `IN_STOCK` or `RESERVED`; set vehicle `stock_status=IN_PREP`. |
| Workshop complete | existing complete | If `STOCK_PREP`, **do not** create invoice. Sum task line costs (parts cost + labor internal cost) → ledger `WORKSHOP_COST`. Each fee line is booked as external cost (`ADJUSTMENT`, category `OTHER`, note = line text); a fee line without a cost blocks finishing until it is entered, 0.00 confirmed (AUT-4682; booking only the difference of a linked supplier bill follows with AUT-4363). Set vehicle `stock_status` back to `IN_STOCK` (or `RESERVED` if still reserved). |

### OpenAPI Regeneration

- [ ] `npm --prefix apps/core-api run openapi:generate`
- [ ] `npm --prefix apps/core-web run api:types:generate`

---

## State machines

### VehiclePurchase

`DRAFT → RECEIVED` (receive). `DRAFT → CANCELLED`. No other transitions. `RECEIVED` is terminal.

### VehicleSale

`DRAFT → INVOICED` (finalize). `DRAFT → CANCELLED`. `INVOICED` is terminal (invoice cancellation does not auto-restock in A — document as out of scope).

### Vehicle stock_status (USED)

`ON_ORDER` unused in A receive-immediate path (reserved for C). A receive goes straight to `IN_STOCK`.

`IN_STOCK → RESERVED` (patch reserve). `RESERVED → IN_STOCK` (clear reserve). `IN_STOCK|RESERVED → IN_PREP` (stock-prep start). `IN_PREP → IN_STOCK|RESERVED` (stock-prep complete). `IN_STOCK|RESERVED → SOLD` (sale finalize, then role becomes CUSTOMER).

Atomic `updateMany` on `id + stock_status + tenant_id` for every transition (ADR-0011).

### WorkshopOrder STOCK_PREP

Same operational states as customer repair through `COMPLETED`. **`COMPLETED` is terminal** — no `INVOICED` transition.

---

## UX Compliance

### Layout & Actions

- [ ] Page-level actions top-right.
- [ ] Top-left: title / badges only.
- [ ] Header `text-2xl font-semibold tracking-tight`, subtitle `text-slate-500`.

### List Pages

- [ ] Stock list create button: `+ Vehicle` (starts purchase).
- [ ] Search VIN, plate, make, model, color.
- [ ] Sortable DataTable headers.
- [ ] `StatusBadge` for `stock_status` (add `ON_ORDER`, `RESERVED`, `IN_PREP`, `SOLD` to `statusClassMap` if missing; `IN_STOCK` already exists).
- [ ] Row click → stock detail.
- [ ] Right-click Delete only on draft purchases, not on received stock cars.

### Form Handling

- [ ] Purchase and sale documents: debounced 750ms auto-save while `DRAFT`.
- [ ] Stock detail isolated fields (mileage, notes, reserve): save-on-blur `InlineEdit`.

### Real-Time Sync

- [ ] Add `VEHICLE_PURCHASE` and `VEHICLE_SALE` to `SUPPORTED_ENTITY_TYPES` and `DashboardEntityType`.
- [ ] Frontend `dashboard-entity-map.ts`: those types + existing `VEHICLE` invalidate `vehicleStockKeys`.
- [ ] Do **not** broadcast every `VehicleLedgerEntry` (invalidate via parent vehicle/purchase/sale).

---

## Component Design

| Component | Location | Purpose |
|-----------|----------|---------|
| `VehicleStockList` | `apps/core-web/src/pages/vehicle-stock/` | Operational stock list |
| `VehicleStockDetail` | `apps/core-web/src/pages/vehicle-stock/` | Ledger, reserve, location, prep, sell |
| `VehiclePurchasePage` | `apps/core-web/src/pages/vehicle-stock/` | Draft/receive purchase (vendor or customer seller) |
| `VehicleSalePage` | `apps/core-web/src/pages/vehicle-stock/` | Buyer, price, live margin/VAT, finalize |
| `vehicleStockKeys` | `apps/core-web/src/api/vehicle-stock.ts` | Query key factory |
| Nav group | `App.tsx` / `AppSidebar.tsx` | “Vehicle Stock” under Workshop or own group |

Existing `/vehicles` list stays the CRM/service registry. Stock cars may show a badge there; operational work happens on `/vehicle-stock`.

Invoice PDF: if `tax_mode === MARGIN_SCHEME`, print the margin-scheme legal line for the seller country frozen in the invoice snapshot (`seller.country_iso`): DE `Gebrauchtgegenstände/Sonderregelung – Differenzbesteuerung gemäß § 25a UStG.`; AT `Differenzbesteuerung gemäß § 24 UStG 1994 (Gebrauchtgegenstände).` (AUT-358 constants in `margin-scheme-legal-notes.ts`). The margin PDF shows only the gross total: no net, no VAT line, no cost basis and no margin VAT amount. Do not imply the buyer can deduct input VAT on the full price. See [Margin legal wording and snapshot profile](#margin-legal-wording-and-snapshot-profile-aut-349).

---

## Testing Plan

### Backend E2E (`apps/core-api/test/vehicle-stock-*.e2e-spec.ts`)

- [ ] Vendor purchase receive → vehicle `USED`/`IN_STOCK`, one `PURCHASE` ledger row, tenant isolation.
- [ ] Private customer purchase receive → same, `seller_type=CUSTOMER`.
- [ ] VIN reuse: existing `CUSTOMER` vehicle with same VIN is reused, not duplicated.
- [ ] Double-stock same VIN while `IN_STOCK` → 409.
- [ ] `STOCK_PREP` complete → `WORKSHOP_COST` ledger, no invoice, status back to `IN_STOCK`.
- [ ] Sale blocked while `STOCK_PREP` open.
- [ ] Sale finalize: invoice `MARGIN_SCHEME`, `total_tax` matches `marginVatGross`, vehicle becomes buyer `CUSTOMER`, ledger `SALE`.
- [ ] Margin zero or negative cost>price → `total_tax = 0`.
- [ ] Cross-tenant vehicle id → 404.
- [ ] Receive/finalize against `lock_date` → 400.
- [x] AT dealer sale (AUT-349): invoice PDF carries the AT wording and no VAT amount; the full Stornorechnung snapshot has the AT seller, `CREDIT_NOTE` title and no VAT buckets.
- [ ] A API rejects creating `NEW`/`DEMO`/`TRADE_IN`/`STANDARD` if those fields are exposed.

### Unit

- [ ] `marginVatGross` table: sale 12000, cost 10000, 20% → VAT = 20000/120 = 333.33 (document expected rounding).
- [ ] `costBasis` ignores `SALE` rows.
- [x] Margin country profile selection (AT, DE; other countries fail closed) and the Stornorechnung wording chain for AT and DE (AUT-349).

### Frontend

- [ ] Visual QA stock list, purchase, sale margin preview, PDF legal text.
- [ ] Visual approval of the AT and DE margin invoice and Stornorechnung fixtures (AUT-349; manifest `PENDING`, accountant gate in the section below).

---

## Appendix: B / C / D hooks (do not implement)

**B Trade-in (implemented in AUT-443, see the section above):** `VehicleSale.trade_in_purchase_id` + `VehiclePurchase.acquisition_kind=TRADE_IN` with `seller_type=CUSTOMER`. Receive flips buyer’s existing VIN to `USED`. Invoice nets sale minus allowance.

**C New:** purchase `inventory_role=NEW`, `tax_scheme=STANDARD`; sale `Invoice.tax_mode=STANDARD`. `ON_ORDER` used when ordered but not received.

**D Demo:** `inventory_role=DEMO`; own-use via `STOCK_PREP` (or later `OWN_USE`); sale typically `STANDARD` VAT (accountant confirm).

---

## Open Questions

1. **§24 cost basis:** decided 2026-12-20 (AUT-3568): only the purchase price reduces the margin VAT base; `costBasis()` counts for gross profit only. To be confirmed by a tax advisor, together with the correction procedure for old sales.
2. **Revenue group:** Create a seed `RevenueGroup` for used-vehicle margin sales, or snapshot a fixed string?
3. **Invoice cancellation / restock:** Out of scope for A. Confirm before building credit notes for vehicle sales.
4. **VIN length/checksum:** Enforce ISO 3779 17-character VIN in the DTO?

---

## References

- ADR-0016: `docs/internal/01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md`
- ADR-0002, ADR-0003, ADR-0004, ADR-0005, ADR-0009, ADR-0011, ADR-0013
- CRM Vehicle spec: `vehicle-management.md` (identity; not stock)
- `docs/deletion-policy.md`

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | [Used Vehicle Trading](https://linear.app/auto-core-platform/project/used-vehicle-trading-85bd7ec3553f) |
| Milestone | M1 Used buy-stock-sell |
| Issues | AUT-119, AUT-120, AUT-121, AUT-122, AUT-123, AUT-124, AUT-125, AUT-126 |

## Stock Age and Margin Reports (E12)

The read-only Reports view at `/vehicle-stock/reports` exposes:

- `GET /api/vehicle-stock/reports/stock-age`: active-site dealer vehicles in `USED`, `NEW`, or `DEMO` roles except sold stock, with elapsed days, current ledger cost basis, draft asking price when present, status, and lot. Stock-in uses completed purchase `received_at`, falling back to the earliest `PURCHASE` ledger posting date. A missing date remains visible and is marked explicitly. `cost_basis` is `null` when the purchase price is missing: nothing is recorded, or an opening-balance car still has the price 0 (later costs do not count as a basis). `summary.totals.missing_cost_count` counts these cars, `missing_cost=true` lists them and they sort last by cost basis; the stock value sum is unchanged. For callers who see no cost in the reports (neither `vehicle_stock.cost.read` nor `vehicle_stock.report.margin`) the count is removed and the filter is ignored (AUT-3620). For a past day (`asOf`), `cost_basis` is `null` when the receipt valid on that day is an opening balance without a price.
- `GET /api/vehicle-stock/reports/margin?from=YYYY-MM-DD&to=YYYY-MM-DD`: finalized invoices attached to `INVOICED` vehicle sales in the period, excluding cancelled sales and invoices with finalized credit notes. Historical margin uses `VehicleSale.cost_basis_snapshot`; it never recalculates from later ledger entries.
- With several legal entities (AUT-3623) both reports total each company apart (`by_company`, row `company_name`, CSV column), and `legalEntityId` narrows them to one. A sale or minus row belongs to the company of its invoice, even after the site moved; stock belongs to the company that holds its site today. The companies are those of the report's sites plus those of its rows; with only one, nothing changes.
- Age buckets are 0–30, 31–60, 61–90, 91–180, and over 180 days. The reports are paginated and tenant/site scoped. `over_90` is an additional combined filter for the dashboard link.
- `GET /api/vehicle-stock/reports/margin-vat-corrections` (`vehicle_stock.report.margin`): `v1` sales whose stored margin VAT differs from the purchase-price rule, as CSV with invoice, date, sale price, purchase price, old VAT, new VAT, difference and whether the invoice is in an accounting export. Read only.
- The calculated profit at the asking price deducts all costs, and margin VAT on asking price minus purchase price.
- CSV export contains the currently visible page, uses German headers, semicolon fields, decimal commas, and formula-injection protection.
- Money calculations use Decimal and round only at report output. The margin percentage is gross margin divided by net sale price.
- The aged-stock dashboard summary counts vehicles older than 90 days and sums their current cost basis.
- ACP MCP exposes both report queries as read-only tools in the caller's authenticated active-site context.

## Trade-in on the sale invoice (Phase B, AUT-443)

A draft vehicle sale can take the buyer's car in part-payment. The allowance reduces the amount billed; the trade-in car enters stock as a purchase at the allowance (once received, through the existing receive path).

- **Model:** `VehicleSale.trade_in_purchase_id` → `VehiclePurchase` with `acquisition_kind = TRADE_IN`, `seller_type = CUSTOMER` (the buyer), `status = DRAFT`, `purchase_price` = allowance. Expand-only migration `20261009140000_aut443_vehicle_trade_in`: `vehicle_purchases.first_registration_date`, unique `(tenant_id, id)`, and a `RESTRICT` composite foreign key with its index.
- **Endpoints:** `PUT /api/vehicle-sales/:id/trade-in` (create or replace, DRAFT only) and `DELETE /api/vehicle-sales/:id/trade-in` (remove, DRAFT only). `GET /api/vehicle-sales/:id` returns `trade_in_purchase` and `amount_due_preview`.
- **Validation:** allowance greater than zero, not above the sale price, at most two decimals. VIN is 17 characters from the ISO 3779 set (no I, O or Q) and must differ from the sold VIN. Make, model and year are required. First registration cannot be in the future. While a trade-in is attached, the buyer cannot change, the sale price cannot drop below the allowance, and the sale cannot move to another site (the trade-in purchase is site-owned).
- **Netting:** the invoice has the sale line at the sale price and a trade-in credit line at minus the allowance in the same margin tax mode and revenue group. `total_gross` is the amount billed (sale minus allowance) and equals the sum of the lines. `total_tax` is the margin VAT on the full sale price, because the trade-in value is part of the consideration for the sold car. `total_net` stays sale minus margin VAT, so the margin report and revenue aggregates keep their meaning. For trade-in invoices, net plus tax therefore equals the sale price, not the amount billed.
- **AT actual value (AUT-4240):** the exception to the line above. For an AT margin sale the form has "Tatsächlicher Wert" (`vehicle_purchases.trade_in_actual_value`, null = the allowance). Below the allowance, the margin VAT of the sold car is computed on the sale price minus the excess (§ 4 Abs 6 UStG), and the receipt of the trade-in books `PURCHASE` = actual value plus `ADJUSTMENT` = excess, so the stock cost stays the allowance. Invoice amounts and payments do not change; DE and sales with shown VAT drop the value at invoicing (a car already received gets the excess back as purchase price; refused once that car is sold). Once invoiced, the value cannot be agreed anew or taken out: credit the invoice and take the sale back. A take-back that keeps the traded-in car drops the actual value the same way, so the car cost the agreed amount; if it is already resold, its figures stay, the dialog says to correct them by hand and the audit row records the excess. Open for the accountant: whether the excess is posted as a revenue reduction (the export books the allowance).
- **Snapshot and audit:** the trade-in line is frozen in the finalized invoice snapshot. Setting, changing and removing the trade-in write `VehicleSale` UPDATE audit rows with before and after. Finalize writes a netting audit row with the invoice id and number, the allowance and the amount due.
- **Ownership:** a trade-in purchase cannot be edited, cancelled or deleted through the generic purchase endpoints. It is not listed as an `ON_ORDER` row on the stock list.
- **High-value recipient UID gate:** on a vehicle sale with a trade-in, the EUR 10,000 business-recipient check uses the consideration, which is the amount billed plus the trade-in allowance, so a trade-in cannot bring a sale under the threshold. Other invoices are unchanged.
- **Credit notes:** all invoices with a negative line or quantity (vehicle sale or not) are refused with `NEGATIVE_LINE_CREDIT_UNSUPPORTED`, on create, update and finalize. The credit engine would otherwise drop the trade-in line from a full credit and over-refund the buyer. Supporting credits needs the credit engine to reverse negative lines, plus an accountant decision (follow-up).
- **Take-back after a full credit note (AUT-4418):** a trade-in does not block it. The sold car returns to stock at its old cost basis. The dialog asks what happens to the traded-in car (`POST /api/vehicle-sales/:id/reverse`, `trade_in`: `KEEP` default, or `RETURN`). Keep: the purchase is unchanged; the full credit note leaves the trade-in value as customer credit. Return: the purchase is cancelled (with its counter booking and owner reset if already received) and the `TRADE_IN_OFFSET` payment is reversed. Return is refused while the car is sold, reserved or in preparation, the receipt period is locked, or the credit was already paid out or offset. Tax assumption (review: AUT-4493): the sale's VAT is corrected in the period of the take-back (§ 17 UStG); a kept trade-in is an own purchase and is not touched. The accounting export (DATEV, AUT-4883) then writes one row `VEHICLE_TRADE_IN_RETURN` on the day of the return: customer account against trade-in account, the opposite of the trade-in row of the invoice. The amount is the value frozen on the invoice less corrections booked since (AUT-4602), also for a car that was never received. An invoice already in a file names the account; otherwise the profile does. A kept car gets no such row. RZL and BMD book the trade-in by hand, so its return too.
- **Standard VAT (AUT-4507):** new cars, demo cars, used cars with VAT shown and waived margin sales take a trade-in the same way: full price and full VAT on the invoice, the trade-in only lowers the open amount. The traded-in car gets its tax basis from its own seller: private means margin scheme, a business seller has to choose before the car enters stock. The DATEV export books the sale plus one untaxed trade-in posting against `marginScheme.tradeInAccount` (the margin scheme need not be switched on). RZL and BMD have no approved posting and block the invoice. Open: the export books no input VAT for a traded-in car with shown VAT.
- **E-invoice limit (AUT-4507):** a sale with a trade-in cannot be issued as a structured e-invoice (the CII writer has no approved mapping for the part payment). Where the buyer needs one, invoicing is refused with `E_INVOICE_TRADE_IN_UNSUPPORTED` before a number is assigned; the sale stays a draft. Margin sales are refused with their own code.
- **Open for the accountant:** confirm that margin VAT is computed on the full sale price (trade-in value included), that net plus tax is not expected to equal the billed amount on trade-in invoices, and that the UID threshold applies to the consideration before the trade-in credit.
- **Out of scope here:** receive-side changes for trade-in vehicles, Eurotax/Schwacke valuation, Kaufvertrag PDF changes (AUT-442), and NoVA (AUT-405).

## Margin legal wording and snapshot profile (AUT-349)

Decisions for the margin-scheme (`MARGIN_SCHEME`) document path under [ADR-0023](../../01-ADR/2026-09-20-legal-invoicing-and-accounting-export.md). Built without waiting for accountant approval; the approval gate is recorded below and in the ADR-0023 deferral log.

- **Snapshot sufficiency: no new field, no snapshot version change, no migration.** The committed v2 snapshot already freezes the data that selects the wording and identifies the profile:

  | Frozen field | Margin invoice value | Used for |
  |---|---|---|
  | `seller.country_iso` | `AT` or `DE`, as committed | Selects the AUT-358 wording on the invoice, the Stornorechnung and the on-screen note |
  | `country_profile_version` | `legal-invoicing-v1` | Country profile version of the document |
  | `items[].accounting_allocation.profileCode` / `profileVersion` / `countryIso` | `ACP-RZL-AT-EUR-1` or `ACP-DATEV-DE-EUR-1`, with version | Accounting profile identity per line; export stays with AUT-350 and AUT-369 |
  | `margin.calculation_profile` | `vehicle-margin-v2` | Margin calculation version; `cost_basis`, `purchase_price`, `margin_tax` and `tax_rate` are internal. `v1` documents (VAT on sale minus cost basis, 20 %) stay unchanged |
  | `tax_mode` | `MARGIN_SCHEME` | Selects the margin rendering path |

  Snapshots are hashed and never edited, so existing documents keep their content. The wording text is not frozen per document: it resolves from code constants at render time. Any AT or DE wording change therefore needs a new country profile version and a version-keyed resolver first (ADR-0023 deferral log).
- **Wording follows the seller country.** AT seller → AT wording; DE seller → DE wording. Any other country is refused when the snapshot is built (`MARGIN_SCHEME_SELLER_COUNTRY_UNSUPPORTED`), and the note helper fails closed. The wording comes from the committed snapshot, not from the live legal entity.
- **No margin amount is shown as deductible VAT.** Margin invoices and Stornorechnungen show the gross total and the legal line only: no net, no VAT line, no cost basis, no margin VAT. Stored VAT buckets are empty (`tax_breakdown: []`, `total_tax: 0.00`). A margin Stornorechnung previously stored a 20% bucket with zero tax; it now mirrors the original snapshot.
- **Stornorechnung is full-document only (ADR-0023).** It copies the original's seller, `tax_mode`, `margin` block and wording, and carries the title `Stornorechnung`. Quantity splits of margin credits are refused (LI-11 in `legal-invoicing-credit-notes.e2e-spec.ts`); a gross price reduction is a `Rechnungskorrektur` that lowers the margin VAT (AUT-2947, `credit-note-margin-reduction.e2e-spec.ts`).
- **Visual fixtures.** `apps/core-api/scripts/document-branding-visual-fixtures.ts` adds `at-margin-square-logo` (AT margin invoice, branded), `at-margin-credit-note` and `de-margin-credit-note` (unbranded Stornorechnungen). The render suite asserts the country's note, the absence of the other country's note and the absence of VAT lines, and writes the artifacts with an approval manifest that stays `PENDING`.
- **Accountant gate (ADR-0023).** AT and DE margin wording and fixtures still need accountant approval before the margin profile is activated for production. Recording the reviewer, date and evidence in the manifest is the gate; nothing in the code waits for it.
- **E2E.** `vehicle-stock-sale-invoicing.e2e-spec.ts` runs an AT dealer sale through finalize, renders the invoice with the real renderer, asserts the AT note and the absence of VAT amounts, issues a full Stornorechnung and asserts its snapshot.

## Opening balance for cars already in stock (AUT-4384)

**Status: accepted on 2026-12-25, implemented.** Decision: [ADR-0016 amendment of 2026-12-24](../../01-ADR/2026-08-15-vehicle-stock-not-parts-inventory.md).

**Model:** new value `OPENING_BALANCE` in `VehicleAcquisitionKind`. Two import types, because an import job has one file: `VEHICLE_STOCK_OPENING` and `VEHICLE_STOCK_OPENING_COST`. The link to the import job comes from `ExternalIdMapping`; there is no extra column.

**Files.** Proposed for a later revision of the [canonical format](../Platform/migration-csv-format.md); version 1.1 stays unchanged.

`vehicle_stock_opening.csv`

| Column | Value | Rule |
|---|---|---|
| external_id | required id | One purchase |
| vehicle_external_id | required id | Vehicle from `vehicles.csv`; one open stock row per vehicle |
| site_code | required code | Site that owns the car |
| location_code | optional code | Vehicle lot of the site; blank = the lot the normal receipt would choose |
| inventory_role | required enum | `USED`, `NEW`, `DEMO` |
| tax_basis | required enum | `PRIVATE_SELLER`, `VAT_SHOWN`, `DEALER_MARGIN`, `EXEMPT_NO_VAT`, `EU_TAX_FREE` |
| received_on | required date | Original receipt date, not after the cutover date |
| purchase_price | required money | `VAT_SHOWN`: **gross** amount of the seller's invoice including VAT (exception for another VAT rate: see "Gross or net matters"). All others: the amount paid. 0.00 = price not known yet, see below. Only the purchase itself: later costs, bonuses and depreciation go into the cost file. |
| seller_vendor_external_id | optional id | Not together with a customer |
| seller_customer_external_id | optional id | Not together with a vendor |
| seller_invoice_number | conditional text | Required for `EXEMPT_NO_VAT` and `EU_TAX_FREE`, like a normal purchase |

`vehicle_stock_opening_costs.csv`

| Column | Value | Rule |
|---|---|---|
| external_id | required id | One cost row |
| opening_external_id | required id | Row in `vehicle_stock_opening.csv` |
| posting_date | required date | Not before `received_on`, not after the cutover date |
| amount | required money | Net, **positive or negative**, not 0.00. Negative for depreciation and bonuses |
| cost_category | required enum | `PAINT`, `TRANSPORT`, `INSPECTION`, `REPAIR`, `OTHER`; new: `DEPRECIATION`, `BONUS` |
| notes | optional text | |

**Gross or net matters.** Example Austria: bought for 20,000.00 net / 24,000.00 gross with shown VAT, sold for 30,000.00 gross (25,000.00 net).

| Value in the file | Cost in ACP | Gross profit |
|---|---|---|
| 24,000.00 (correct) | 20,000.00 | 5,000.00 |
| 20,000.00 (wrong) | 16,666.67 | 8,333.33 |

Many old systems and the stock account hold the net value. The extractor adds the VAT for `VAT_SHOWN`; the dry run shows both values. ACP takes the input VAT out with the rate valid at the sale. For a car bought at another rate (Germany, second half of 2020: 16 %) the extractor therefore uses the current rate, so that the net cost stays right; the row gets a warning, because the gross value then differs from the seller's invoice. The import recognises such a row by a German site, `VAT_SHOWN` and `received_on` from 1 July to 31 December 2020.

**Where the values come from.** Old systems often book everything on the car in one ledger. The extractor must separate it:

- Purchase price = the purchase document of the current stay in stock, with its credit notes. The sum of all rows is **not** the purchase price. If depreciation or a bonus is mixed in, the margin VAT is wrong.
- Depreciation (typical for demo cars) and manufacturer bonuses = own rows with a negative amount.
- Repair and preparation costs can be on a separate account and may need a second source.
- `DEPRECIATION` and `BONUS` are accepted only by this import. This import does not change the screen for later costs, which accepts only positive amounts today (`CreateVehicleCostDto`, AUT-3589). Whether ACP books depreciation of demo cars itself is a separate decision.

**Rules**

- The costs of a car may not bring its **net** cost basis (purchase price without deductible VAT) below 0.00. For a car with a price this is a row error; for a car without a price the rule is checked when the price is added.
- The tax basis must fit the seller, with the same check as a normal purchase (`vehicle-tax.ts`). New and demo cars are always sold with standard VAT, whatever the basis. A new or demo car bought from a private person is accepted with a warning.
- If the old system has no seller, the row is imported with a warning. The seller type follows the tax basis (`PRIVATE_SELLER` = customer, otherwise vendor), and the page shows "seller unknown".
- **Owner:** the import ends the owner of the car and clears its main contact, like the normal intake, and keeps the previous owner for a later cancellation.
- **Lot:** a site without a vehicle lot is an error in the dry run, before any car is imported.
- **Price 0.00:** typical for new cars whose invoice has not arrived, but also for old records of cars that are long gone. In a local test import a large part of the new cars had no value. Before the import a person checks **that each of these cars is really there**; the dry run lists them with VIN and days in stock. The row is imported with a warning and the car is marked "purchase price missing". A sale is refused as today (`VEHICLE_SALE_PURCHASE_PRICE_MISSING`). For such a car the import books **no** `PURCHASE` row. The price is added once with "Einkaufspreis nachtragen": in one transaction it books exactly one `PURCHASE` row, sets `VehiclePurchase.purchase_price`, adds the amount to `stock_cost_basis` and writes an audit entry. If the seller's invoice arrives after the switch, accounting books it; ACP does not.
- **Cost cycle:** today a `PURCHASE` row starts a new stock cycle and older rows are ignored (`vehicle-cost.ts`). A price added later would therefore drop the imported costs. For an `OPENING_BALANCE` purchase the cycle starts at the `createdAt` of the purchase, not of its `PURCHASE` row.
- **Unknown year:** needs AUT-4306 (vehicle import) and a purchase that accepts "unknown". The invoice text of a sale must leave the year out; today it would print 0.
- Own rental and courtesy cars are fleet, not trading stock (`LoanerVehicle`). They are not part of this file; the row is an error with this hint, never a demo car.
- A car that is currently in stock (`stock_status` set) or was sold in ACP is refused.
- Closed accounting periods do not block opening rows with older dates, because nothing is posted. The normal purchase keeps its check.
- A second run of the same file changes nothing.
- The purchase page shows "Anfangsbestand" and the import job. Prices and dates cannot be edited there. A later cost correction is an adjustment row with a reason.
- **No batch undo:** both new import types are added to `DOC_OR_FINANCIAL_IMPORT_TYPES` in `import-undo.guard.ts`.
- **Cancelling one car:** by counter entries dated on the day of the cancellation, without the period check for the old receipt date, while the car has no sale, reservation, workshop cost or move. The purchase and its imported cost rows are all reversed. If the files are then imported again, a row whose purchase is cancelled counts as new: the mapping moves to the new purchase, and its cost rows are booked again for it.

**Cars in a special state**

| State in the old system | What to do |
|---|---|
| Reserved or sold, not invoiced | Import as in stock; set the reservation by hand from a signed list; the deposit stays in accounting |
| Invoiced, not handed over | Not stock; hand over with the old papers |
| Ordered, not received | Not in the file; separate list, receive in ACP as a normal purchase |

**Dry run totals** by site, role and tax basis: number, purchase price as in the file, **net book value** (purchase price without deductible VAT, plus later costs), number of cars without a price. A person compares the net book value with the accounts of the old system before the import is applied. Depreciation booked per car is in the cost file, so these cars match the accounts. A general write-down that exists only in the accounts, without a car, stays a difference; it is explained in the reconciliation sheet, and the purchase price is not changed.

**Acceptance cases**

| # | Case | Expected |
|---|---|---|
| 1 | Used car received 100 days before the cutover | 100 days in stock on the cutover day |
| 2 | Purchase 10,000.00 and paint 500.00, margin basis | Cost for gross profit 10,500.00; margin VAT uses 10,000.00 |
| 3 | `VAT_SHOWN` 24,000.00, sold for 30,000.00 (AT) | Net book value 20,000.00, gross profit 5,000.00 |
| 4 | Demo car from a private person | Imported with a warning, sold with standard VAT |
| 5 | Missing tax basis | Row error |
| 6 | Price 0.00, then sale | Imported with a warning; sale refused until the price is added |
| 7 | Same file twice | No new rows |
| 8 | `EU_TAX_FREE`, price 0.00, transport 500.00, price 20,000.00 added three weeks later | Cost basis and stock value 20,500.00 |
| 9 | Car with cost 500.00: import, cancel, import both files again | One open purchase, cost counted once |
| 10 | Cancel a car that has a workshop cost | Refused, reason shown |
| 11 | Accounting export for the cutover month | No opening row |
| 12 | Unknown model year, then sale | Imported with a warning; no "0" on the invoice |
| 13 | `EU_TAX_FREE` without invoice number | Row error |
| 14 | No seller known, `VAT_SHOWN` | Imported with a warning, sold with standard VAT |
| 15 | Vehicle has an owner from `vehicles.csv` | Owner ended, car no longer in the customer's file |
| 16 | Site without a vehicle lot | Dry run error |
| 17 | Demo car, `VAT_SHOWN` 24,000.00 (AT), depreciation −3,000.00, sold for 24,000.00 | Net book value 17,000.00; gross profit 3,000.00 |
| 18 | `PRIVATE_SELLER` 10,000.00, bonus −400.00, sold for 12,000.00 (AT) | Margin VAT from 2,000.00 = 333.33; the bonus does not change it; gross profit 2,066.67 |
| 19 | Purchase 1,000.00, cost row −1,200.00 | Row error |
