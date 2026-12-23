-- AUT-4159: remember which work order line carries a set's storage fee.
ALTER TABLE "tyre_sets" ADD COLUMN "storage_fee_line_item_id" TEXT;

CREATE INDEX "tyre_sets_tenant_id_storage_fee_line_item_id_idx" ON "tyre_sets"("tenant_id", "storage_fee_line_item_id");

CREATE UNIQUE INDEX "workshop_task_line_items_tenant_id_id_key" ON "workshop_task_line_items"("tenant_id", "id");

-- Postgres 15 column-list ON DELETE SET NULL (Prisma onDelete: SetNull cannot emit the column list; SQL is authoritative)
ALTER TABLE "tyre_sets" ADD CONSTRAINT "tyre_sets_tenant_id_storage_fee_line_item_id_fkey"
  FOREIGN KEY ("tenant_id", "storage_fee_line_item_id") REFERENCES "workshop_task_line_items"("tenant_id", "id")
  ON DELETE SET NULL ("storage_fee_line_item_id") ON UPDATE CASCADE;

-- Already billed sets: the fee line was written right after the check-in event that names the order.
-- Sets whose line no longer exists stay unlinked, so their fee is open again.
UPDATE "tyre_sets" AS s
SET "storage_fee_line_item_id" = billed."line_id"
FROM (
  SELECT DISTINCT ON (e."tenant_id", e."tyre_set_id")
    e."tenant_id", e."tyre_set_id", li."id" AS "line_id"
  FROM "tyre_set_events" AS e
  JOIN "workshop_tasks" AS t
    ON t."tenant_id" = e."tenant_id" AND t."workshop_order_id" = e."workshop_order_id"
  JOIN "workshop_task_line_items" AS li
    ON li."tenant_id" = t."tenant_id" AND li."workshop_task_id" = t."id"
    AND li."type" = 'FEE' AND li."item_no" = 'EINL'
    AND li."createdAt" BETWEEN e."createdAt" - INTERVAL '1 second' AND e."createdAt" + INTERVAL '1 minute'
  WHERE e."event_type" = 'CHECK_IN'
  ORDER BY e."tenant_id", e."tyre_set_id", e."createdAt" DESC, li."createdAt" ASC
) AS billed
WHERE s."tenant_id" = billed."tenant_id"
  AND s."id" = billed."tyre_set_id"
  AND s."storage_fee_period" IS NOT NULL;
