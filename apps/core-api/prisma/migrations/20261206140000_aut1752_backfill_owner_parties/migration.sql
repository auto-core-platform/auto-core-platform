-- AUT-1752: vehicles that predate vehicle_parties (or came from imports that wrote customer_id
-- directly) have a main contact but no OWNER row. Give each one an open-ended OWNER so a later
-- owner change ends it and keeps the previous customer in the history. Vehicles that already have
-- any OWNER or PREVIOUS_OWNER row are left alone: an open-ended row would overlap that history,
-- and the writer archives their main contact when the owner changes.
INSERT INTO "vehicle_parties" ("id", "tenant_id", "vehicle_id", "customer_id", "role", "valid_from", "valid_to", "source", "updatedAt")
SELECT gen_random_uuid()::text, v."tenant_id", v."id", v."customer_id", 'OWNER', NULL, NULL, 'LEGACY_IMPORT', CURRENT_TIMESTAMP
FROM "vehicles" v
WHERE v."customer_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "vehicle_parties" p
    WHERE p."tenant_id" = v."tenant_id"
      AND p."vehicle_id" = v."id"
      AND p."role" IN ('OWNER', 'PREVIOUS_OWNER')
  );
