-- AUT-4397: cancelling an open free-text part request sets CANCELLED (AUT-2506), which the check refused.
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
      AND ("part_execution_status" IS NULL OR "part_execution_status" IN ('REQUESTED', 'CANCELLED'))
    )
  );
