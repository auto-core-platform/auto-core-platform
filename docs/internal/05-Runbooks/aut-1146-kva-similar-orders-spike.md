# AUT-1146 Spike: KVA-Vorschlag aus ähnlichen Aufträgen – Datenmenge und Read-only-Prototyp

## Purpose

Measure whether a tenant has enough comparable completed work orders to support a later "KVA from similar orders" proposal (on top of AUT-542), using a read-only prototype on the tenant's own data only — **no LLM, no schema migration, no product write path**.

- **Gate for any later proposal feature:** Do not emit a suggestion under **5** similar matches (`matchCount < 5` → `BELOW_GATE`).
- **LLM block ([AUT-395](https://linear.app/auto-core-platform/issue/AUT-395)):** OpenRouter / Jev / any model provider is strictly off-limits in this spike (including "just for ranking").
- **Pilot customer naming rule:** Refer only to "pilot customer", never the real customer name.

## Documented Similarity Rule (Deterministic, No LLM)

A historical order counts as a comparable match for a target job `{ vehicleMake, laborOperationId | itemNo, asOf, windowDays = 365 }` when all of the following hold:

1. **Completed order:** `WorkshopOrder.status IN ('COMPLETED', 'INVOICED')`.
2. **Has labour line(s):** At least one `WorkshopTaskLineItem` with `type = 'LABOR'`.
3. **Recent window:** `WorkshopOrder.createdAt` is within `[asOf - windowDays, asOf]` (`WorkshopOrder` has no `completedAt` column, so `createdAt` is the immutable schema-backed timestamp).
4. **Same vehicle make:** `normalize(vehicleMake)` (`trim` + `lowercase`, SQL `LOWER(BTRIM(v.make))`) matches.
5. **Same labour operation bucket key:**
   - When `laborOperationId` (`labor_operation_id`) is present, key is `op:<laborOperationId>` (does not fall back to `itemNo`).
   - Otherwise, when `normalize(itemNo)` (`LOWER(BTRIM(li.item_no))`) is non-empty, key is `item:<normalize(itemNo)>`.
6. **Minimum match gate (`>= 5`):**
   - `matchCount >= 5` → `gateStatus = 'MEETS_GATE'`, read-only arithmetic summary (`sampleSize`, `medianQuantity`, `medianUnitPrice`, `minUnitPrice`, `maxUnitPrice`).
   - `matchCount < 5` → `gateStatus = 'BELOW_GATE'`, `proposal = null` (no suggestion emitted).

## Read-only Prototype Script

Script: [`apps/core-api/scripts/spike-kva-similar-orders.ts`](../../../apps/core-api/scripts/spike-kva-similar-orders.ts)  
Unit test: [`apps/core-api/scripts/spike-kva-similar-orders.spec.ts`](../../../apps/core-api/scripts/spike-kva-similar-orders.spec.ts)

- Strictly read-only: uses only `workshopOrder.count` (or in-memory fixture evaluation); contains no `create`, `update`, `delete`, `$queryRaw`, or model-provider calls.
- Refuses DB execution when `CI=true` so it cannot run against production from CI.

Local fixture runs:

```bash
# 10 similar completed labour jobs -> MEETS_GATE + read-only arithmetic summary
npx --workspace=core-api tsx scripts/spike-kva-similar-orders.ts --fixture=above-gate

# 3 similar completed labour jobs -> BELOW_GATE + proposal: null
npx --workspace=core-api tsx scripts/spike-kva-similar-orders.ts --fixture=below-gate
```

## Approved One-Off Production Aggregate Count (Operator Runbook)

Dejan approved (2026-12-01) a **one-off read-only aggregate count on production** for the pilot customer tenant. Coding agents must **not** access production; an operator with read-only DB access runs the aggregate `COUNT(*)` queries below and pastes **only the numeric integers** onto Linear ticket AUT-1146.

### Rules

- **Aggregate integers only:** Never `SELECT` customer names, plates, VINs, descriptions, or operational row payloads.
- **Read-only:** `BEGIN READ ONLY` transaction; no `INSERT`/`UPDATE`/`DELETE`.
- **Single tenant:** Scope every query to `:pilot_tenant_id` (a `psql` client variable; substitute a quoted tenant UUID before running).

### SQL (Read-Only Aggregate Count)

```sql
BEGIN READ ONLY;

-- 1. Total completed/invoiced workshop orders for the pilot customer
SELECT COUNT(*)::int AS total_completed_orders
FROM workshop_orders wo
WHERE wo.tenant_id = :pilot_tenant_id
  AND wo.status IN ('COMPLETED', 'INVOICED');

-- 2. Completed/invoiced workshop orders that have at least one LABOR line item
SELECT COUNT(DISTINCT wo.id)::int AS completed_orders_with_labor
FROM workshop_orders wo
JOIN workshop_tasks wt
  ON wt.tenant_id = wo.tenant_id
 AND wt.workshop_order_id = wo.id
JOIN workshop_task_line_items li
  ON li.tenant_id = wt.tenant_id
 AND li.workshop_task_id = wt.id
WHERE wo.tenant_id = :pilot_tenant_id
  AND wo.status IN ('COMPLETED', 'INVOICED')
  AND li.type = 'LABOR';

-- 3. Completed/invoiced orders with LABOR lines in the last 365 days (by createdAt)
SELECT COUNT(DISTINCT wo.id)::int AS completed_orders_with_labor_365d
FROM workshop_orders wo
JOIN workshop_tasks wt
  ON wt.tenant_id = wo.tenant_id
 AND wt.workshop_order_id = wo.id
JOIN workshop_task_line_items li
  ON li.tenant_id = wt.tenant_id
 AND li.workshop_task_id = wt.id
WHERE wo.tenant_id = :pilot_tenant_id
  AND wo.status IN ('COMPLETED', 'INVOICED')
  AND li.type = 'LABOR'
  AND wo."createdAt" >= NOW() - INTERVAL '365 days'
  AND wo."createdAt" <= NOW();

-- 4. Count of (normalized_make, operation_key) buckets with >= 5 completed orders in 365d
SELECT COUNT(*)::int AS buckets_meeting_gate_5
FROM (
  SELECT
    LOWER(BTRIM(v.make)) AS normalized_make,
    COALESCE(
      'op:' || li.labor_operation_id::text,
      'item:' || NULLIF(LOWER(BTRIM(li.item_no)), '')
    ) AS operation_key
  FROM workshop_orders wo
  JOIN vehicles v
    ON v.id = wo.vehicle_id
   AND v.tenant_id = wo.tenant_id
  JOIN workshop_tasks wt
    ON wt.tenant_id = wo.tenant_id
   AND wt.workshop_order_id = wo.id
  JOIN workshop_task_line_items li
    ON li.tenant_id = wt.tenant_id
   AND li.workshop_task_id = wt.id
  WHERE wo.tenant_id = :pilot_tenant_id
    AND wo.status IN ('COMPLETED', 'INVOICED')
    AND li.type = 'LABOR'
    AND (li.labor_operation_id IS NOT NULL OR BTRIM(li.item_no) <> '')
    AND wo."createdAt" >= NOW() - INTERVAL '365 days'
    AND wo."createdAt" <= NOW()
  GROUP BY
    LOWER(BTRIM(v.make)),
    COALESCE(
      'op:' || li.labor_operation_id::text,
      'item:' || NULLIF(LOWER(BTRIM(li.item_no)), '')
    )
  HAVING COUNT(DISTINCT wo.id) >= 5
) buckets;

COMMIT;
```

### Operator Checklist

This PR leaves AUT-1146 open until an operator with read-only access completes the checklist below and posts the findings directly on the Linear ticket (do not commit tenant data to the repo):

- [ ] Run inside `BEGIN READ ONLY` against the pilot customer `tenant_id`.
- [ ] Verify output contains **only** the 4 integer columns (`total_completed_orders`, `completed_orders_with_labor`, `completed_orders_with_labor_365d`, `buckets_meeting_gate_5`).
- [ ] Paste the 4 integers onto AUT-1146 (do not include tenant name, customer data, plates, or line text).
- [ ] Record Go/No-Go on AUT-1146:
  - **GO** for a follow-up implementation ticket if `completed_orders_with_labor_365d` is substantial and `buckets_meeting_gate_5 >= 1` (showing the `>= 5` match gate is reachable in real data).
  - **NO-GO / DEFER** if `buckets_meeting_gate_5 = 0` (re-evaluate once more completed orders accumulate).
