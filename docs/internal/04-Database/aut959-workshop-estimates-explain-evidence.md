---
title: "AUT-959 workshop estimates cursor list: EXPLAIN evidence"
date: "2026-12-03"
status: draft
tags: [platform, tables, adr-0035, workshop, estimates]
---

# AUT-959 workshop estimates cursor list: EXPLAIN evidence

## Timestamp precision

`workshop_estimate_versions."sent_at"` is `timestamp(3) without time zone` (nullable) in `prisma/schema.prisma`, matching the cursor encoding (`Date.toISOString()`, UTC ISO with milliseconds, or `null`).

## Additive index

Migration `20261203120000_aut959_workshop_estimate_versions_cursor_index` adds:

```sql
CREATE INDEX IF NOT EXISTS "workshop_estimate_versions_tenant_id_sent_at_id_idx"
  ON "workshop_estimate_versions" ("tenant_id", "sent_at", "id");
```

This supports keyset ordering on `ORDER BY sent_at DESC NULLS LAST, id DESC` (and `ASC NULLS LAST, id ASC`) scoped by `tenant_id`, while `workshop_estimates` already has `(tenant_id, site_id)` and `estimate_number` GIN trigram (`workshop_estimates_estimate_number_trgm_idx`) indexes.

## Query shapes

1. **Default first block (`sent_at DESC NULLS LAST, id DESC`, limit 51):**
   Uses `workshop_estimate_versions_tenant_id_sent_at_id_idx` (Index Scan Backward on `tenant_id = $1`) joined to `workshop_estimates` (`site_id = $2`), stopping after 51 matching rows.
2. **Next block (keyset continuation):**
   Same index scan with keyset filter `sent_at < $sv OR (sent_at = $sv AND id < $id) OR sent_at IS NULL` (or `sent_at IS NULL AND id < $id` once in the NULL tail).
3. **Capped count probe (`limit 1001`):**
   `SELECT id FROM workshop_estimate_versions WHERE tenant_id = $1 AND ... LIMIT 1001` — bounded to 1,001 rows (`cappedCountFromRows`: `1,000` -> `isCapped: false`, `1,001` -> `isCapped: true`).
