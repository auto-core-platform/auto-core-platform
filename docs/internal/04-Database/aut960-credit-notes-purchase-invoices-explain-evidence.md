---
title: "AUT-960 credit notes and incoming bills cursor lists: EXPLAIN evidence"
date: "2026-12-04"
status: draft
tags: [platform, tables, adr-0035, credit-notes, purchase-invoices]
---

# AUT-960 credit notes and incoming bills cursor lists: EXPLAIN evidence

## Column types

- `credit_notes."createdAt"` is `timestamp(3)`, `credit_notes."date"` is `date` (never null). The cursor carries `Date.toISOString()` (UTC, milliseconds); a `date` value is UTC midnight and round-trips unchanged.
- `purchase_invoices."due_date"`, `"invoice_date"` and `"createdAt"` are `timestamp(3)` (never null); `vendor_invoice_number` is `text` (never null). `purchase_invoices` has no `site_id`: visibility is the tenant, as in the offset list. The cursor still binds the active site and the Scope Context digest.

## Additive indexes

Migration `20261204170000_aut960_credit_notes_purchase_invoices_cursor_indexes`:

```sql
CREATE INDEX IF NOT EXISTS "credit_notes_tenant_id_site_id_createdAt_id_idx"
  ON "credit_notes" ("tenant_id", "site_id", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "purchase_invoices_tenant_id_due_date_id_idx"
  ON "purchase_invoices" ("tenant_id", "due_date", "id");
```

`credit_notes (tenant_id, site_id, date)` already exists and serves the `date` sort (incremental sort on `id`). `invoice_date`, `createdAt` and `vendor_invoice_number` on incoming bills have no dedicated index: they read the tenant's rows through `tenant_id` and use a top-N sort, which is bounded by the tenant's own bill count. No index is added for them until a real plan asks for it.

## Plans

Local PostgreSQL 16, synthetic data (60,000 rows per table spread over 20 tenants, 3 sites), `ANALYZE`d, rolled back afterwards. `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)`:

```
--- credit notes: first block createdAt DESC
                                                         QUERY PLAN                                                         
----------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "credit_notes_tenant_id_site_id_createdAt_id_idx" on credit_notes (actual rows=51 loops=1)
         Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
(3 rows)

--- credit notes: next block
                                                                                     QUERY PLAN                                                                                      
-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "credit_notes_tenant_id_site_id_createdAt_id_idx" on credit_notes (actual rows=51 loops=1)
         Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
         Filter: (("createdAt" < '2026-01-10 00:00:00'::timestamp without time zone) OR (("createdAt" = '2026-01-10 00:00:00'::timestamp without time zone) AND (id < 'zzz'::text)))
(4 rows)

--- credit notes: capped count probe
                                             QUERY PLAN                                              
-----------------------------------------------------------------------------------------------------
 Limit (actual rows=1000 loops=1)
   ->  Bitmap Heap Scan on credit_notes (actual rows=1000 loops=1)
         Recheck Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
         Heap Blocks: exact=1000
         ->  Bitmap Index Scan on credit_notes_tenant_id_site_id_date_idx (actual rows=1000 loops=1)
               Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
(6 rows)

--- credit notes: date DESC
                                                       QUERY PLAN                                                        
-------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Incremental Sort (actual rows=51 loops=1)
         Sort Key: date DESC, id DESC
         Presorted Key: date
         Full-sort Groups: 1  Sort Method: quicksort  Average Memory: 33kB  Peak Memory: 33kB
         Pre-sorted Groups: 1  Sort Method: top-N heapsort  Average Memory: 34kB  Peak Memory: 34kB
         ->  Index Scan Backward using credit_notes_tenant_id_site_id_date_idx on credit_notes (actual rows=201 loops=1)
               Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
(8 rows)

--- purchase invoices: first block due_date ASC
                                                    QUERY PLAN                                                    
------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan using purchase_invoices_tenant_id_due_date_id_idx on purchase_invoices (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3'::text)
(3 rows)

--- purchase invoices: next block
                                                                                  QUERY PLAN                                                                                   
-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Index Scan using purchase_invoices_tenant_id_due_date_id_idx on purchase_invoices (actual rows=51 loops=1)
         Index Cond: (tenant_id = 't-3'::text)
         Filter: ((due_date > '2026-03-01 00:00:00'::timestamp without time zone) OR ((due_date = '2026-03-01 00:00:00'::timestamp without time zone) AND (id > 'aaa'::text)))
         Rows Removed by Filter: 600
(5 rows)

--- purchase invoices: capped count probe
                                                 QUERY PLAN                                                 
------------------------------------------------------------------------------------------------------------
 Limit (actual rows=1001 loops=1)
   ->  Bitmap Heap Scan on purchase_invoices (actual rows=1001 loops=1)
         Recheck Cond: (tenant_id = 't-3'::text)
         Heap Blocks: exact=345
         ->  Bitmap Index Scan on purchase_invoices_tenant_id_invoice_number_key (actual rows=3000 loops=1)
               Index Cond: (tenant_id = 't-3'::text)
(6 rows)

--- purchase invoices: invoice_date DESC (no dedicated index)
                                                    QUERY PLAN                                                    
------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=51 loops=1)
   ->  Sort (actual rows=51 loops=1)
         Sort Key: invoice_date DESC, id DESC
         Sort Method: top-N heapsort  Memory: 36kB
         ->  Bitmap Heap Scan on purchase_invoices (actual rows=3000 loops=1)
               Recheck Cond: (tenant_id = 't-3'::text)
               Heap Blocks: exact=1035
               ->  Bitmap Index Scan on purchase_invoices_tenant_id_invoice_number_key (actual rows=3000 loops=1)
                     Index Cond: (tenant_id = 't-3'::text)
(9 rows)
```

Reading: the default first blocks (`createdAt DESC` on credit notes, `due_date ASC` on incoming bills) stop after 51 rows on the new indexes. The next-block keyset clause is applied as an index filter on the same scan (as for the other ADR-0035 lists). The capped-count probe is `LIMIT 1001` and reads at most 1,001 rows (`cappedCountFromRows`: 1,000 rows give `isCapped: false`, 1,001 give `{ count: 1000, isCapped: true }`).
