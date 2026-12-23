-- AUT-4164: rim type NULL = nobody said; NONE = tyres only.
-- The UI never asked, so the stored default NONE is not an answer and becomes NULL.
-- Imported sets keep it: the import requires rim_type.

ALTER TABLE "tyre_sets" ALTER COLUMN "rim_type" DROP DEFAULT;
ALTER TABLE "tyre_sets" ALTER COLUMN "rim_type" DROP NOT NULL;

UPDATE "tyre_sets" AS s
SET "rim_type" = NULL
WHERE s."rim_type" = 'NONE'
  AND NOT EXISTS (
    SELECT 1
    FROM "tyre_set_events" AS e
    WHERE e."tenant_id" = s."tenant_id"
      AND e."tyre_set_id" = s."id"
      AND e."event_type" = 'IMPORT_BASELINE'
  );
