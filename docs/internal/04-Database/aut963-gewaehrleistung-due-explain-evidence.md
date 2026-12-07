---
title: "AUT-963 warranty due cursor list: EXPLAIN evidence"
date: "2026-12-07"
status: draft
tags: [platform, tables, adr-0035, vehicle-stock]
---

# AUT-963 warranty due cursor list: EXPLAIN evidence

## Live path and column types

- Live list: `VehicleStockController.gewaehrleistungDue` (`GET /api/vehicle-stock/gewaehrleistung-due`), permission `vehicle_stock.gewaehrleistung.read` (site). The unpaged list orders by `gewaehrleistung_ends_on ASC, id ASC`; that is the cursor sort (`id` tiebreaker in the same direction).
- `vehicle_sales.gewaehrleistung_ends_on` is `date`, never null inside the list (the window predicate excludes null). The cursor carries `Date.toISOString()` (UTC midnight) and round-trips unchanged under a non-UTC runtime.

## Additive index

Migration `20261207120000_aut963_gewaehrleistung_due_cursor_index`:

```sql
CREATE INDEX IF NOT EXISTS "vehicle_sales_tenant_id_site_id_gewaehrleistung_ends_on_id_idx"
  ON "vehicle_sales" ("tenant_id", "site_id", "gewaehrleistung_ends_on", "id")
  WHERE "status" = 'INVOICED' AND "buyer_is_consumer" = true AND "gewaehrleistung_ends_on" IS NOT NULL;
```

Partial on the list's own predicates, so it only holds invoiced consumer sales.

## Plans

Local PostgreSQL 16, synthetic data (60,000 sales over 20 tenants, 3 sites, 120 end days, a quarter drafts, a fifth non-consumer), `ANALYZE`d, in a rolled-back temp table with the same indexes. Window of 90 days. `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)`:

```
--- first block gewaehrleistung_ends_on ASC
 Limit (actual rows=51 loops=1)
   ->  Index Only Scan using ..._gewaehrleistung_ends_on_id_idx on vs (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3' AND site_id = 's-0' AND gewaehrleistung_ends_on >= '2026-12-07' AND gewaehrleistung_ends_on <= '2027-03-07')
         Heap Fetches: 51

--- next block
 Limit (actual rows=51 loops=1)
   ->  Index Only Scan using ..._gewaehrleistung_ends_on_id_idx on vs (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3' AND site_id = 's-0' AND gewaehrleistung_ends_on >= '2026-12-07' AND gewaehrleistung_ends_on <= '2027-03-07')
         Filter: ((gewaehrleistung_ends_on > '2026-12-20') OR ((gewaehrleistung_ends_on = '2026-12-20') AND (id > 'v-1')))
         Rows Removed by Filter: 500

--- capped count probe
 Limit (actual rows=1000 loops=1)
   ->  Bitmap Heap Scan on vs (actual rows=1000 loops=1)
         ->  Bitmap Index Scan on ..._gewaehrleistung_ends_on_id_idx (actual rows=1000 loops=1)
               Index Cond: (tenant_id = 't-3' AND site_id = 's-0' AND gewaehrleistung_ends_on >= ... AND gewaehrleistung_ends_on <= ...)
```

Reading: the first block stops after 51 rows on the new index; the next-block keyset clause is an index filter on the same scan (as for the other ADR-0035 lists). The capped-count probe is `LIMIT 1001` and reads at most 1,001 rows (`cappedCountFromRows`: 1,000 rows give `isCapped: false`, 1,001 give `{ count: 1000, isCapped: true }`). The relation guards (`vehicle`, `customer` of the same tenant) are existence checks on the primary keys of the joined rows and do not change the access path.
