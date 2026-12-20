---
title: "Global Search (backend)"
date: "2026-10-23"
module: "Search"
status: draft
linear-project: "N/A"
linear-milestone: "N/A"
tags:
  - feature-spec
  - search
  - multi-tenancy
---

# Global Search (backend)

## Summary

> The command palette uses one `POST /api/search/stream` after a 300 ms debounce. Each provider sends ranked results independently under the same tenant, site and role rules as `GET /api/search`.

---

## Endpoint

`GET /api/search?q=&types=&limit=`

`POST /api/search/stream` accepts the same fields as a JSON body. Keeping `q` in the body keeps it out of hosted request URLs. The response is UTF-8 NDJSON with one group per line, in completion order. `VITE_SEARCH_API_BASE_URL` points to Cloud Run in production because Firebase Hosting buffers responses from rewrites.

| Param | Rule |
|---|---|
| `q` | Trimmed. At least 2 characters; a purely numeric input may be 1 character. At most 100. |
| `types` | Optional, comma-separated subset of the 20 types. Types the session role may not see are dropped silently. |
| `limit` | Results per type. Default 5, maximum 10. |

Both routes are `@MechanicAccessible()`. TECH sessions get `200` with their restricted types.

## Result format

```json
{
  "groups": [
    {
      "type": "customer",
      "results": [
        { "type": "customer", "id": "…", "title": "…", "subtitle": "…", "href": "/customers/…", "score": 0.8, "siteId": "…" }
      ],
      "error": "unavailable"
    }
  ]
}
```

- The grouped GET response and the palette display groups in registry order: `customer`, `vehicle`, `stock_vehicle`, `tyre_set`, `workshop_order`, `appointment`, `estimate`, `sales_order`, `vehicle_sale`, `invoice`, `credit_note`, `part`, `labor_operation`, `vendor`, `purchase_order`, `purchase_invoice`, `employee`, `user`, `legal_entity`, `site`.
- `siteId` is set only for site-scoped types. A provider failure or 2.5 s timeout yields `error: "unavailable"` and an empty `results` array for that provider.
- Order inside a group: active-site hits first, then `score` descending, then the provider's database order (which always ends in `id`).
- Each provider contributes one `search provider timing` log entry with `type`, `outcome` and `durationMs`. Group timings by `type` and investigate durations above 300 ms. Search text, result content and provider error messages are excluded.

## Matching

The parser classifies the trimmed input (first match wins): `uuid`, `email` (contains `@`), `vin` (17 characters, ISO 3779 charset, at least one letter), `phone` (6+ digits, starts with `+` or `0`), `number` (digits only, or 2+ letters, a dash and a digit later, like `RE-2026-0012`), `plate`, `name`. Independently of the kind, a plate-shaped input keeps its normalised plate (`AB-123` is a `number` and a plate) and an input of 6 to 17 VIN-charset characters keeps an upper-cased VIN fragment.

Each provider runs three parallel queries against the trigram indexes from AUT-661 / AUT-664 (`ILIKE`, `take: limit`, `select` only):

| Tier | Filter | Score |
|---|---|---|
| exact | `equals` (case-insensitive) | 1 |
| prefix | `startsWith` | 0.8 |
| contains | `contains` | 0.5 |

`%`, `_` and `\` typed by the user are escaped, so they are literal characters. The best tier wins per entity; there is no `count()` anywhere.

Two fields are narrower than the tiers: an email is looked up exact and as prefix only (no contains), and a plate is matched exact and prefix only (no contains), on `vehicles.plate_normalized` and on `vehicles.plate_after_district` (AUT-2491: the plate without district code and separators, generated column, `W-QA24B` → `QA24B`), so `QA24` and `QA24B` find `W-QA24B` directly. Both are served by btree indexes `(tenant_id, plate_normalized)` and `(tenant_id, plate_after_district text_pattern_ops)`; there is no trigram index for plates. A VIN fragment uses the same three tiers, with the contains tier being a suffix match (`endsWith`).

| Type | Matches |
|---|---|
| customer | uuid → id; email; phone; name words (first/last/company); `ExternalIdMapping.external_id` (exact/prefix) |
| vehicle | `inventory_role = CUSTOMER`. `plate_normalized`, VIN fragment, make/model words; `ExternalIdMapping.external_id` (exact/prefix) |
| stock_vehicle | Dealer roles with a `stock_status`, same matching as vehicle |
| tyre_set | `label`, uuid, vehicle (plate/VIN/make/model), customer (name/email/phone) |
| workshop_order | order number, uuid, vehicle (plate/VIN/make/model), customer (name/email/phone) |
| appointment | scheduled workshop orders (`scheduled_start_at != null`), same matching as workshop_order |
| estimate | `estimate_number`, uuid, workshop order vehicle/customer |
| sales_order | `order_number`, uuid, customer, vehicle |
| vehicle_sale | `sale_number`, uuid, buyer (customer), vehicle |
| invoice | `invoice_number`, uuid, vehicle, customer. Only issued invoices (those with a number) |
| credit_note | `credit_number`, uuid, original invoice customer. Only finalized credit notes (those with a number) |
| part | SKU, name words, uuid |
| labor_operation | `code`, `description` words, uuid |
| vendor | `name` words, `account_number`, `email`, uuid |
| purchase_order | `order_number`, vendor `name`, uuid |
| purchase_invoice | `invoice_number`, `vendor_invoice_number`, vendor `name`, uuid |
| employee | `name` words, uuid |
| user | active `TenantMember`: `User.email`, `firstName`, `lastName`, uuid |
| legal_entity | `name` words, `tax_number`, `registration_number`, uuid |
| site | `name` words, `code`, uuid |

The plate normaliser is shared with the vehicle import (`vehicle/vehicle-plate.util.ts`): whitespace, hyphens and dots are removed and letters upper-cased. `vehicles.plate_normalized` holds `normalizePlate(plate)`. The migration backfills it with an equivalent SQL expression (an e2e test runs the migration statement and `normalizePlate` on the same sample plates), and every write path that sets `plate` goes through `withPlateNormalized`: `VehicleService` create/update (via the persistence service), the dealer stock lot payload (purchase receive), workshop intake and registration intake, the vehicle import, and the seed fixtures.

The backfill upper-cases with the database's `UPPER`, which follows the database locale for non-ASCII letters (and keeps a sharp s that JS turns into `SS`); plates are ASCII in practice. A vehicle written by an old instance during a rolling deploy can have a NULL `plate_normalized` until it is next edited; re-running the backfill `UPDATE ... WHERE plate_normalized IS NULL` closes that.

Known gap: phone numbers match the stored formatting only (as typed, or without separators). There is no normalised phone column; a follow-up ticket covers it.

Case-insensitivity and umlauts: Postgres `ILIKE` matches German umlauts (`ä`, `ö`, `ü`) case-insensitively (`MÜLLER` finds `Müller`). It does not fold `ß` to `ss` (`strasse` does not match `Straße`) and accent folding (`unaccent`) is not in place today.

## Role matrix

| Role | customer, vehicle, workshop_order, appointment | tyre_set | stock_vehicle, estimate, sales_order, vehicle_sale, invoice, credit_note, part, labor_operation, vendor, purchase_order, purchase_invoice | employee, user, legal_entity, site |
|---|---|---|---|---|
| OWNER, ADMIN | yes | yes | yes | yes |
| SALES | yes | yes | yes | – |
| DEMO | yes | – | yes | – |
| TECH | – | – | – | – |

TECH receives only `mechanic_task` results (`MechanicTaskSearchProvider`, the only provider that allows TECH): no customer, vehicle, workshop order, appointment or tyre set hit, so no customer name, e-mail or phone reaches a mechanic through search (AUT-2493, ADR-0014 §8.2). The providers keep a defensive `restricted` mode for TECH (names only, no contact data). Any other role (service or API key principals) receives no groups.

## Site rule (ADR-0022)

- `tenant_id` comes only from the tenant context.
- Site-scoped types (`tyre_set`, `workshop_order`, `appointment`, `estimate`, `sales_order`, `vehicle_sale`, `invoice`, `credit_note`, `purchase_order`) return the active site's hits first and hits of the caller's other authorized sites after, with `siteId`. Authorized sites are active `SiteMembership` joined to an active `TenantMember`; no request parameter is read. Rows without a `site_id` are not returned.
- `stock_vehicle` is visible for the active site only, like `GET /api/vehicle-stock/:id`.
- `customer`, `vehicle`, `part`, `labor_operation`, `vendor`, `purchase_invoice`, `employee`, `user`, `legal_entity`, and `site` are tenant-wide.
- If the site scope cannot be resolved, site-scoped types return nothing (fail closed).

## Providers

Providers sit behind the `SEARCH_PROVIDERS` injection token (`createSearchProviders`). Each declares `allowedRoles`; `SearchService` filters by the session role and runs the rest with `Promise.allSettled`. A failing provider is logged with its type and error class only. Neither the query, nor names, emails, phone numbers or titles are logged.

## Database Impact

`vehicles.plate_normalized` (nullable `TEXT`) with a btree index on `(tenant_id, plate_normalized)`; expand-only migrations for `pg_trgm` GIN indexes across searched text columns.

### Deletion Policy Impact

None. The endpoint is read-only.
