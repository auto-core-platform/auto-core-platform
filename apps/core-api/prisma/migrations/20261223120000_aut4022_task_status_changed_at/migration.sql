-- AUT-4022: since when a task has its status. "updatedAt" also moves on line-item writes (line_items_version), so it
-- cannot say how long a task has been waiting. A trigger keeps the column, whichever code path writes the status.
ALTER TABLE "workshop_tasks" ADD COLUMN "status_changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Existing rows: a wait a mechanic started is stored on the paused labor entry; otherwise the last task change.
UPDATE "workshop_tasks" AS t
   SET "status_changed_at" = COALESCE(
         (SELECT MAX(l."ended_at")
            FROM "labor_entries" AS l
           WHERE l."tenant_id" = t."tenant_id"
             AND l."workshop_task_id" = t."id"
             AND l."pause_reason"::text = t."status"::text),
         t."updatedAt");

CREATE FUNCTION acp_workshop_task_status_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."status_changed_at" := now() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;

CREATE TRIGGER "workshop_tasks_status_changed_at"
  BEFORE UPDATE OF "status" ON "workshop_tasks"
  FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION acp_workshop_task_status_changed();
