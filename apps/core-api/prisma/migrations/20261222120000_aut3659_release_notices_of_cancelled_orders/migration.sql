-- AUT-3659: cancelling an order used to keep its open campaign and recall notices "planned".
-- Release them, so they count as open again and can be planned on a new order. Resolved notices stay
-- untouched. Every release gets the same audit row as a release in the application.
WITH released AS (
  UPDATE "vehicle_notices" AS notice
  SET "resolved_workshop_order_id" = NULL,
      "updatedAt" = CURRENT_TIMESTAMP
  FROM "workshop_orders" AS cancelled
  WHERE cancelled."tenant_id" = notice."tenant_id"
    AND cancelled."id" = notice."resolved_workshop_order_id"
    AND cancelled."status" = 'CANCELLED'
    AND notice."status" = 'OPEN'
  RETURNING notice.*, cancelled."id" AS "released_order_id"
)
INSERT INTO "audit_logs"
  ("id", "tenant_id", "entity_type", "entity_id", "action", "actor_type", "source", "before", "after")
SELECT
  gen_random_uuid()::text,
  released."tenant_id",
  'VehicleNotice',
  released."id",
  'UPDATE',
  'SYSTEM',
  'migration:aut3659',
  snapshot."value" || jsonb_build_object('resolved_workshop_order_id', released."released_order_id"),
  snapshot."value" || jsonb_build_object('resolved_workshop_order_id', NULL)
FROM released
CROSS JOIN LATERAL (
  SELECT jsonb_build_object(
    'vehicle_id', released."vehicle_id",
    'type', released."type",
    'title', released."title",
    'body', released."body",
    'status', released."status",
    'external_ref', released."external_ref",
    'resolved_at', released."resolved_at",
    'resolution_reason', released."resolution_reason",
    'resolution_note', released."resolution_note"
  ) AS "value"
) AS snapshot;
