-- AUT-3189: at most one open labor entry per mechanic (parallel starts booked the same time twice).
-- Surplus open entries are ended first. The entry kept open per tenant and employee is the one on an
-- IN_PROGRESS task, then the earliest one. A surplus entry ends where the kept one begins, or at its own
-- start (no duration) when it began later, so no hour is counted twice from the open entries.
WITH "ranked" AS (
  SELECT
    le."id",
    le."tenant_id",
    first_value(le."started_at") OVER w AS "kept_started_at",
    row_number() OVER w AS "position"
  FROM "labor_entries" le
  JOIN "workshop_tasks" t
    ON t."tenant_id" = le."tenant_id" AND t."id" = le."workshop_task_id"
  WHERE le."ended_at" IS NULL
  WINDOW w AS (
    PARTITION BY le."tenant_id", le."employee_id"
    ORDER BY (t."status" = 'IN_PROGRESS') DESC, le."started_at", le."id"
  )
)
UPDATE "labor_entries" AS surplus
SET
  "ended_at" = GREATEST(surplus."started_at", "ranked"."kept_started_at"),
  "pause_reason" = 'OTHER',
  "updatedAt" = CURRENT_TIMESTAMP
FROM "ranked"
WHERE surplus."tenant_id" = "ranked"."tenant_id"
  AND surplus."id" = "ranked"."id"
  AND "ranked"."position" > 1;

CREATE UNIQUE INDEX "labor_entries_one_open_per_employee_key"
  ON "labor_entries" ("tenant_id", "employee_id")
  WHERE "ended_at" IS NULL;
