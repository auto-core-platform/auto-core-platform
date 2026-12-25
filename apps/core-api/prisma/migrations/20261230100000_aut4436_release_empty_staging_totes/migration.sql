-- AUT-4436: open orders that hold a staging tote with nothing staged in it let go of it, so others can use it.
-- Cancelled orders keep their box until the parts desk confirms it went back to stock (AUT-4079).
UPDATE "workshop_orders" AS o
SET "staging_location_id" = NULL
WHERE o."staging_location_id" IS NOT NULL
  AND o."status" IN ('SCHEDULED', 'INTAKE', 'IN_PROGRESS')
  AND NOT EXISTS (
    SELECT 1
    FROM "parts_reservations" AS r
    JOIN "workshop_task_line_items" AS l
      ON l."id" = r."workshop_task_line_item_id" AND l."tenant_id" = r."tenant_id"
    JOIN "workshop_tasks" AS t
      ON t."id" = l."workshop_task_id" AND t."tenant_id" = l."tenant_id"
    WHERE t."workshop_order_id" = o."id"
      AND t."tenant_id" = o."tenant_id"
      AND r."quantity_staged" > 0
  );
