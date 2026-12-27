-- AUT-3204: a §57a task is a flag of its own instead of an exact title.
ALTER TABLE "workshop_tasks" ADD COLUMN "is_pickerl" BOOLEAN NOT NULL DEFAULT false;

-- Both spellings that exist in the data (order intake and online booking / demo data).
UPDATE "workshop_tasks"
SET "is_pickerl" = true
WHERE "tenant_id" IN (SELECT "id" FROM "tenants")
  AND "title" IN ('§57a Begutachtung', '§57a-Begutachtung');

-- Tasks renamed or translated after they got the §57a checklist.
UPDATE "workshop_tasks" AS task
SET "is_pickerl" = true
FROM "workshop_inspections" AS inspection
JOIN "inspection_templates" AS template
  ON template."tenant_id" = inspection."tenant_id"
  AND template."id" = inspection."inspection_template_id"
WHERE inspection."tenant_id" = task."tenant_id"
  AND inspection."workshop_task_id" = task."id"
  AND template."code" = 'PICKERL_57A_PREP';
