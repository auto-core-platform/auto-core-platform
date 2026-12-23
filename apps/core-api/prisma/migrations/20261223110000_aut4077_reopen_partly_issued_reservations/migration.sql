-- AUT-4077: issuing (or undoing the issue of) a partly staged quantity left the reservation STAGED although the rest
-- was never staged, so it could not be picked and its stock stayed reserved. One-time repair, data only: such a slice
-- waits again (on its purchase order or for the pick). Every join is tenant-scoped.

CREATE TEMPORARY TABLE "aut4077_stuck" AS
SELECT p."id", p."tenant_id", p."workshop_task_line_item_id"
FROM "parts_reservations" p
WHERE p."status" = 'STAGED'
  AND p."quantity_received" < p."quantity"
  AND p."quantity_consumed" + p."quantity_staged" + p."quantity_returned" < p."quantity";

UPDATE "parts_reservations" p
SET "status" = CASE
      WHEN p."purchase_order_item_id" IS NOT NULL AND p."detached_at" IS NULL THEN 'ORDERED'
      ELSE 'OPEN'
    END::"PartsReservationStatus",
    "updatedAt" = NOW()
FROM "aut4077_stuck" s
WHERE p."id" = s."id" AND p."tenant_id" = s."tenant_id";

-- A line that says "staged" although quantity is missing goes back to the pick list.
UPDATE "workshop_task_line_items" l
SET "part_execution_status" = 'PENDING_PICK', "updatedAt" = NOW()
WHERE (l."id", l."tenant_id") IN (SELECT s."workshop_task_line_item_id", s."tenant_id" FROM "aut4077_stuck" s)
  AND l."part_execution_status" = 'STAGED'
  AND l."quantity" > (
    SELECT COALESCE(SUM(p."quantity_consumed" + p."quantity_staged"), 0)
    FROM "parts_reservations" p
    WHERE p."workshop_task_line_item_id" = l."id" AND p."tenant_id" = l."tenant_id"
  );

DROP TABLE "aut4077_stuck";
