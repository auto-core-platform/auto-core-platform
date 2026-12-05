---
title: "AUT-962 tyre storage cursor list: EXPLAIN evidence"
date: "2026-12-05"
status: draft
tags: [platform, tables, adr-0035, tyre-storage]
---

# AUT-962 tyre storage cursor list: EXPLAIN evidence

## Live path and column types

- Live list: `TyreStorageController.list` (`GET /api/tyre-sets`), permission `tyre.set.read` (site). Related views (`due-for-swap`, `by-customer`, `by-vehicle`) are not paged list surfaces (unpaged envelopes) and stay as they are.
- The offset list has no client sort; it orders by `updatedAt DESC`. `tyre_sets."updatedAt"` is `timestamp(3)` (never null), so the cursor sort is `updatedAt DESC, id DESC` (same-direction `id` tiebreaker). The cursor carries `Date.toISOString()` (UTC, milliseconds) and round-trips unchanged under a non-UTC runtime. Every other column or computed sort stays offset.

## Additive index

Migration `20261205140000_aut962_tyre_sets_cursor_index`:

```sql
CREATE INDEX IF NOT EXISTS "tyre_sets_tenant_id_site_id_updatedAt_id_idx"
  ON "tyre_sets" ("tenant_id", "site_id", "updatedAt", "id");
```

## Plans

Local PostgreSQL 16, synthetic data (60,000 rows spread over 20 tenants and 3 sites), `ANALYZE`d, rolled back afterwards. `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)`:

```
--- first block updatedAt DESC
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "tyre_sets_tenant_id_site_id_updatedAt_id_idx" on tyre_sets (actual rows=51 loops=1)
         Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))

--- next block
 Limit (actual rows=51 loops=1)
   ->  Index Scan Backward using "tyre_sets_tenant_id_site_id_updatedAt_id_idx" on tyre_sets (actual rows=51 loops=1)
         Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
         Filter: (("updatedAt" < '2026-02-01 00:00:00') OR (("updatedAt" = '2026-02-01 00:00:00') AND (id < 'zzz'::text)))
         Rows Removed by Filter: 420

--- capped count probe
 Limit (actual rows=1000 loops=1)
   ->  Bitmap Heap Scan on tyre_sets (actual rows=1000 loops=1)
         Recheck Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
         ->  Bitmap Index Scan on tyre_sets_tenant_id_site_id_status_idx (actual rows=1000 loops=1)
               Index Cond: ((tenant_id = 't-3'::text) AND (site_id = 's-0'::text))
```

Reading: the default first block stops after 51 rows on the new index; the next-block keyset clause is an index filter on the same scan (as for the other ADR-0035 lists). The capped-count probe is `LIMIT 1001` and reads at most 1,001 rows (`cappedCountFromRows`: 1,000 rows give `isCapped: false`, 1,001 give `{ count: 1000, isCapped: true }`); the probe above found exactly 1,000 rows for the chosen site.
