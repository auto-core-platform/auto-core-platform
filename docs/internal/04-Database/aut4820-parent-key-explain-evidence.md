---
title: "Parent-key index query-plan evidence (AUT-4820)"
date: "2026-12-30"
status: draft
tags: [platform, tables, database]
---

# Parent-key index query-plan evidence (AUT-4820)

The statements Prisma sends for reading one workshop order and one invoice (captured from the Prisma query log), run on a disposable local PostgreSQL 16 with **invented** data: two tenants, each with 20,000 workshop orders, 60,000 tasks, 300,000 task lines, 40,000 invoices and 240,000 invoice lines. Timings are from one local run, not from QA or production.

Reproduce: `tools/aut4820-parent-key-explain/seed-synthetic.sql`, then `explain-queries.sql`, against a freshly migrated, disposable database.

| Query | Before | After |
| --- | --- | --- |
| Tasks of one order | Bitmap scan of the whole tenant, 22.5 ms, 1,829 buffers | Index scan, 0.16 ms, 4 buffers |
| Lines of those tasks | Parallel sequential scan, 61.4 ms, 9,534 buffers | Index scan, 0.17 ms, 27 buffers |
| Lines of one invoice (by `invoice_id`) | Parallel sequential scan, 22.3 ms, 6,856 buffers | Bitmap index scan, 0.13 ms, 9 buffers |
| Lines of one invoice (tenant and `invoice_id`) | Parallel sequential scan, 27.1 ms, 6,856 buffers | Index scan, 0.04 ms, 9 buffers |

## Column order on `invoice_items`

`InvoiceItem.invoice` is a single-column foreign key, so Prisma reads the lines with `WHERE invoice_id IN (…)` and no tenant filter. An index on `(tenant_id, invoice_id)` only serves that by walking the whole index (749 buffers in the same data set). The index is therefore `(invoice_id, tenant_id)`, which also serves the tenant-filtered reads. The same applies to `sales_order_items`, `credit_note_items.credit_note_id` and `purchase_invoice_lines`.

## Migrations

One `CREATE INDEX CONCURRENTLY` per migration file: writes keep running while the index builds, and Prisma runs a single-statement file outside a transaction. If a build fails, Postgres leaves an `INVALID` index. Drop it, run `prisma migrate resolve --rolled-back <migration>` and deploy again.

## Plans before

```text
== 1 order: tasks
                                                                  QUERY PLAN
-----------------------------------------------------------------------------------------------------------------------------------------------
 Bitmap Heap Scan on workshop_tasks  (cost=647.34..3330.44 rows=2 width=258) (actual time=9.932..22.335 rows=3 loops=1)
   Recheck Cond: (tenant_id = 't1'::text)
   Filter: (workshop_order_id = 't1-o10000'::text)
   Rows Removed by Filter: 59997
   Heap Blocks: exact=1781
   Buffers: shared hit=1829
   ->  Bitmap Index Scan on workshop_tasks_tenant_id_idx  (cost=0.00..647.34 rows=60140 width=0) (actual time=1.944..1.944 rows=60000 loops=1)
         Index Cond: (tenant_id = 't1'::text)
         Buffers: shared hit=48
 Planning:
   Buffers: shared hit=251
 Planning Time: 1.159 ms
 Execution Time: 22.478 ms
(13 rows)

== 2 order: task lines
                                                                  QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------------------------
 Gather  (cost=1000.00..14910.30 rows=13 width=926) (actual time=17.643..61.301 rows=15 loops=1)
   Workers Planned: 2
   Workers Launched: 2
   Buffers: shared hit=96 read=9438
   ->  Parallel Seq Scan on workshop_task_line_items  (cost=0.00..13909.00 rows=5 width=926) (actual time=24.621..54.718 rows=5 loops=3)
         Filter: ((tenant_id = ANY ('{t1,t1,t1}'::text[])) AND (workshop_task_id = ANY ('{t1-o10000-k1,t1-o10000-k2,t1-o10000-k3}'::text[])))
         Rows Removed by Filter: 199995
         Buffers: shared hit=96 read=9438
 Planning:
   Buffers: shared hit=482
 Planning Time: 0.746 ms
 Execution Time: 61.363 ms
(12 rows)

== 3 invoice: lines
                                                         QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------
 Gather  (cost=1000.00..10356.60 rows=6 width=534) (actual time=1.605..22.244 rows=6 loops=1)
   Workers Planned: 2
   Workers Launched: 2
   Buffers: shared hit=6856
   ->  Parallel Seq Scan on invoice_items  (cost=0.00..9356.00 rows=2 width=534) (actual time=2.663..16.684 rows=2 loops=3)
         Filter: (invoice_id = 't1-i20000'::text)
         Rows Removed by Filter: 159998
         Buffers: shared hit=6856
 Planning:
   Buffers: shared hit=229
 Planning Time: 0.411 ms
 Execution Time: 22.330 ms
(12 rows)

== 4 invoice: lines, filtered by tenant as the services do
                                                         QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------
 Gather  (cost=1000.00..10856.30 rows=3 width=534) (actual time=2.623..27.035 rows=6 loops=1)
   Workers Planned: 2
   Workers Launched: 2
   Buffers: shared hit=6856
   ->  Parallel Seq Scan on invoice_items  (cost=0.00..9856.00 rows=1 width=534) (actual time=5.272..21.085 rows=2 loops=3)
         Filter: ((tenant_id = 't1'::text) AND (invoice_id = 't1-i20000'::text))
         Rows Removed by Filter: 159998
         Buffers: shared hit=6856
 Planning Time: 0.127 ms
 Execution Time: 27.066 ms
(10 rows)

```

## Plans after

```text
== 1 order: tasks
                                                                            QUERY PLAN
------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Index Scan using workshop_tasks_tenant_id_workshop_order_id_idx on workshop_tasks  (cost=0.42..11.90 rows=2 width=258) (actual time=0.028..0.030 rows=3 loops=1)
   Index Cond: ((tenant_id = 't1'::text) AND (workshop_order_id = 't1-o10000'::text))
   Buffers: shared hit=4
 Planning:
   Buffers: shared hit=267 read=1
 Planning Time: 0.902 ms
 Execution Time: 0.158 ms
(7 rows)

== 2 order: task lines
                                                                                      QUERY PLAN
---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Index Scan using workshop_task_line_items_tenant_id_workshop_task_id_idx on workshop_task_line_items  (cost=0.42..85.32 rows=13 width=926) (actual time=0.053..0.099 rows=15 loops=1)
   Index Cond: ((tenant_id = ANY ('{t1,t1,t1}'::text[])) AND (workshop_task_id = ANY ('{t1-o10000-k1,t1-o10000-k2,t1-o10000-k3}'::text[])))
   Buffers: shared hit=21 read=6
 Planning:
   Buffers: shared hit=494
 Planning Time: 1.065 ms
 Execution Time: 0.171 ms
(7 rows)

== 3 invoice: lines
                                                                  QUERY PLAN
-----------------------------------------------------------------------------------------------------------------------------------------------
 Bitmap Heap Scan on invoice_items  (cost=4.47..28.01 rows=6 width=534) (actual time=0.076..0.100 rows=6 loops=1)
   Recheck Cond: (invoice_id = 't1-i20000'::text)
   Heap Blocks: exact=6
   Buffers: shared hit=9
   ->  Bitmap Index Scan on invoice_items_invoice_id_tenant_id_idx  (cost=0.00..4.47 rows=6 width=0) (actual time=0.016..0.016 rows=6 loops=1)
         Index Cond: (invoice_id = 't1-i20000'::text)
         Buffers: shared hit=3
 Planning:
   Buffers: shared hit=241
 Planning Time: 0.392 ms
 Execution Time: 0.128 ms
(11 rows)

== 4 invoice: lines, filtered by tenant as the services do
                                                                       QUERY PLAN
---------------------------------------------------------------------------------------------------------------------------------------------------------
 Index Scan using invoice_items_invoice_id_tenant_id_idx on invoice_items  (cost=0.42..16.40 rows=3 width=534) (actual time=0.019..0.027 rows=6 loops=1)
   Index Cond: ((invoice_id = 't1-i20000'::text) AND (tenant_id = 't1'::text))
   Buffers: shared hit=9
 Planning Time: 0.088 ms
 Execution Time: 0.041 ms
(5 rows)

```
