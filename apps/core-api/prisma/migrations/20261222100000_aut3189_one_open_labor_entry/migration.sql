-- AUT-3189: at most one open labor entry per mechanic (parallel starts booked the same time twice).
-- Existing open entries are cleaned first. Ended hours are summed without merging overlaps, so a cleaned
-- entry gets a duration only for time that no other entry of the same tenant and employee covers.
-- The lock keeps a parallel start from adding a duplicate between the cleanup and the index.
LOCK TABLE "labor_entries" IN SHARE ROW EXCLUSIVE MODE;

-- 1. Surplus entries. Kept open per tenant and employee: the one on an IN_PROGRESS task, then the earliest.
--    Only the earliest surplus entry can get a duration (up to the kept start), and only when no ended entry
--    overlaps that span. Every other surplus entry ends at its own start.
WITH "ranked" AS (
  SELECT
    le."id",
    le."tenant_id",
    le."employee_id",
    le."started_at",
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
),
"surplus" AS (
  SELECT
    "ranked".*,
    row_number() OVER (
      PARTITION BY "tenant_id", "employee_id" ORDER BY "started_at", "id"
    ) AS "surplus_position"
  FROM "ranked"
  WHERE "position" > 1
)
UPDATE "labor_entries" AS target
SET
  "ended_at" = CASE
    WHEN "surplus"."surplus_position" = 1
      AND "surplus"."started_at" < "surplus"."kept_started_at"
      AND NOT EXISTS (
        SELECT 1
        FROM "labor_entries" done
        WHERE done."tenant_id" = "surplus"."tenant_id"
          AND done."employee_id" = "surplus"."employee_id"
          AND done."ended_at" > done."started_at"
          AND done."started_at" < "surplus"."kept_started_at"
          AND done."ended_at" > "surplus"."started_at"
      )
    THEN "surplus"."kept_started_at"
    ELSE target."started_at"
  END,
  "pause_reason" = 'OTHER',
  "updatedAt" = CURRENT_TIMESTAMP
FROM "surplus"
WHERE target."tenant_id" = "surplus"."tenant_id"
  AND target."id" = "surplus"."id";

-- 2. The kept entry, when an ended entry already covers part of its running span: on an IN_PROGRESS task it
--    stays open from the end of the covered time; on any other task nobody works on it, so it ends at its start.
WITH "covered" AS (
  SELECT
    le."id",
    le."tenant_id",
    t."status" = 'IN_PROGRESS' AS "is_running",
    max(done."ended_at") AS "until"
  FROM "labor_entries" le
  JOIN "workshop_tasks" t
    ON t."tenant_id" = le."tenant_id" AND t."id" = le."workshop_task_id"
  JOIN "labor_entries" done
    ON done."tenant_id" = le."tenant_id"
    AND done."employee_id" = le."employee_id"
    AND done."ended_at" > done."started_at"
    AND done."ended_at" > le."started_at"
  WHERE le."ended_at" IS NULL
  GROUP BY le."id", le."tenant_id", t."status"
)
UPDATE "labor_entries" AS target
SET
  "started_at" = CASE WHEN "covered"."is_running" THEN "covered"."until" ELSE target."started_at" END,
  "ended_at" = CASE WHEN "covered"."is_running" THEN NULL ELSE target."started_at" END,
  "pause_reason" = CASE WHEN "covered"."is_running" THEN target."pause_reason" ELSE 'OTHER' END,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "covered"
WHERE target."tenant_id" = "covered"."tenant_id"
  AND target."id" = "covered"."id";

CREATE UNIQUE INDEX "labor_entries_one_open_per_employee_key"
  ON "labor_entries" ("tenant_id", "employee_id")
  WHERE "ended_at" IS NULL;
