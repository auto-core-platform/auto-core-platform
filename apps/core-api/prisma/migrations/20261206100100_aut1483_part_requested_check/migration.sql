-- AUT-1483: a free-text PART line (no catalog article) may be REQUESTED. Separate from the enum migration
-- because a new enum value cannot be used in the transaction that adds it.
ALTER TABLE "workshop_task_line_items"
  DROP CONSTRAINT IF EXISTS "workshop_task_line_items_part_status_check";

ALTER TABLE "workshop_task_line_items"
  ADD CONSTRAINT "workshop_task_line_items_part_status_check"
  CHECK (
    (
      "type" IN ('LABOR', 'FEE')
      AND "part_execution_status" IS NULL
    )
    OR (
      "type" = 'PART'
      AND "catalog_item_id" IS NOT NULL
      AND "part_execution_status" IS NOT NULL
    )
    OR (
      "type" = 'PART'
      AND "catalog_item_id" IS NULL
      AND ("part_execution_status" IS NULL OR "part_execution_status" = 'REQUESTED')
    )
  );
