-- AUT-4198: day the wheels were prepared for, and when they were put back on the shelf.
ALTER TABLE "tyre_set_preparations"
  ADD COLUMN "prepared_for_start_at" TIMESTAMP(3),
  ADD COLUMN "returned_at" TIMESTAMP(3);

-- Marks of sets that were checked in, out, moved or disposed of since the tick are over.
UPDATE "tyre_set_preparations" p
SET "unprepared_at" = CURRENT_TIMESTAMP
WHERE p."unprepared_at" IS NULL
  AND EXISTS (
    SELECT 1 FROM "tyre_set_events" e
    WHERE e."tenant_id" = p."tenant_id"
      AND e."tyre_set_id" = p."tyre_set_id"
      AND e."event_type" IN ('CHECK_IN', 'CHECK_OUT', 'MOVED', 'DISPOSED')
      AND e."createdAt" > p."prepared_at"
  );
