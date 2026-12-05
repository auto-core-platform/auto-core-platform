---
title: "AUT-961 purchase orders and suppliers cursor lists: EXPLAIN evidence"
date: "2026-12-05"
status: draft
tags: [platform, tables, adr-0035, purchase-orders, vendors]
---

# AUT-961 purchase orders and suppliers cursor lists: EXPLAIN evidence

## Column types

- `purchase_orders."createdAt"` is `timestamp(3)` (never null), `order_number` is `text` (never null, unique per tenant), `site_id` is `text` and nullable on the row; the list filters on the active site, so rows without a site are never listed (as in the offset list). The cursor carries `Date.toISOString()` (UTC, milliseconds) and round-trips unchanged under a non-UTC runtime.
- `vendors."name"` is `text` (never null), `vendors."createdAt"` is `timestamp(3)` (never null). `vendors` has no `site_id`: visibility is the tenant, as in the offset list. The cursor still binds the active site and the Scope Context digest.

## Additive indexes

Migration `20261205120000_aut961_purchase_orders_vendors_cursor_indexes`:

```sql
CREATE INDEX IF NOT EXISTS "purchase_orders_tenant_id_site_id_createdAt_id_idx"
  ON "purchase_orders" ("tenant_id", "site_id", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "vendors_tenant_id_name_id_idx"
  ON "vendors" ("tenant_id", "name", "id");

CREATE INDEX IF NOT EXISTS "vendors_tenant_id_createdAt_id_idx"
  ON "vendors" ("tenant_id", "createdAt", "id");
```

The purchase order `order_number` sort uses the existing unique index `(tenant_id, order_number)` with an incremental sort on `id`; it needs no new index. Supplier `email` and `account_number` have no ordered index and stay offset.

## Plans

Local PostgreSQL 16, synthetic data (60,000 rows per table spread over 20 tenants; purchase orders over 3 sites), `ANALYZE`d, rolled back afterwards. `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)`:

```
--- purchase orders: first block createdAt DESC
                                                            QUERY PLAN                                                            
----------------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "purchase_orders_tenant_id_site_id_createdAt_id_idx" on purchase_orders (actual rows=51 loops=1)
         Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
(3 rows)

--- purchase orders: next block
                                                                                     QUERY PLAN                                                                                      
-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "purchase_orders_tenant_id_site_id_createdAt_id_idx" on purchase_orders (actual rows=51 loops=1)
         Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
         Filter: (("createdAt" < '2026-02-01 00:00:00'::timestamp without time zone) OR (("createdAt" = '2026-02-01 00:00:00'::timestamp without time zone) AND (id < 'zzz'::text)))
         Rows Removed by Filter: 256
(5 rows)

--- purchase orders: capped count probe
                                            QUERY PLAN                                             
---------------------------------------------------------------------------------------------------
 Limit (actual rows=1000 loops=1)
   ->  Bitmap Heap Scan on purchase_orders (actual rows=1000 loops=1)
         Recheck Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
         Heap Blocks: exact=699
         ->  Bitmap Index Scan on purchase_orders_tenant_id_site_id_idx (actual rows=1000 loops=1)
               Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
(6 rows)

--- purchase orders: order_number ASC (no dedicated index)
                                                     QUERY PLAN                                                      
---------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Incremental Sort (actual rows=51 loops=1)
         Sort Key: order_number, id
         Presorted Key: order_number
         Full-sort Groups: 2  Sort Method: quicksort  Average Memory: 29kB  Peak Memory: 29kB
         ->  Index Scan using purchase_orders_tenant_id_order_number_key on purchase_orders (actual rows=52 loops=1)
               Index Cond: (tenant_id = 't-3'::text)
               Filter: (site_id = 's-0'::text)
               Rows Removed by Filter: 101
(9 rows)

--- vendors: first block name ASC
                                        QUERY PLAN                                        
------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan using vendors_tenant_id_name_id_idx on vendors (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3'::text)
(3 rows)

--- vendors: next block
                                                QUERY PLAN                                                 
-----------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan using vendors_tenant_id_name_id_idx on vendors (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3'::text)
         Filter: ((name > 'Vendor 02500'::text) OR ((name = 'Vendor 02500'::text) AND (id > 'aaa'::text)))
         Rows Removed by Filter: 1500
(5 rows)

--- vendors: createdAt DESC
                                                QUERY PLAN                                                
----------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "vendors_tenant_id_createdAt_id_idx" on vendors (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3'::text)
(3 rows)

--- vendors: capped count probe
                                    QUERY PLAN                                     
-----------------------------------------------------------------------------------
 Limit (actual rows=1001 loops=1)
   ->  Bitmap Heap Scan on vendors (actual rows=1001 loops=1)
         Recheck Cond: (tenant_id = 't-3'::text)
         Heap Blocks: exact=238
         ->  Bitmap Index Scan on vendors_tenant_id_idx (actual rows=3000 loops=1)
               Index Cond: (tenant_id = 't-3'::text)
(6 rows)
```

Reading: the default first blocks (`createdAt DESC` on purchase orders, `name ASC` on suppliers) stop after 51 rows on the new indexes. The next-block keyset clause is applied as an index filter on the same scan (as for the other ADR-0035 lists). The capped-count probe is `LIMIT 1001` and reads at most 1,001 rows (`cappedCountFromRows`: 1,000 rows give `isCapped: false`, 1,001 give `{ count: 1000, isCapped: true }`); the purchase order probe above found exactly 1,000 rows for the chosen site.
