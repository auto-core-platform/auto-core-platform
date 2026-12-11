-- AUT-2148: one-off link of existing vehicles to the tenant brand master. Data only, no schema change.
-- An alias wins over a brand name (same precedence as the identity resolver); existing links are kept.
UPDATE "vehicles" v
SET "make_brand_id" = m.brand_id
FROM (
  SELECT DISTINCT ON (c.vehicle_id) c.vehicle_id, c.brand_id
  FROM (
    SELECT v2."id" AS vehicle_id, a."brand_id" AS brand_id, 0 AS priority
    FROM "vehicles" v2
    JOIN "vehicle_make_aliases" a
      ON a."tenant_id" = v2."tenant_id"
     AND a."alias_normalized" = regexp_replace(public.unaccent(upper(v2."make")), '[^A-Z0-9]', '', 'g')
    JOIN "brands" b
      ON b."id" = a."brand_id"
     AND b."tenant_id" = v2."tenant_id"
     AND b."is_vehicle_make" = true
    WHERE v2."make_brand_id" IS NULL
    UNION ALL
    SELECT v2."id" AS vehicle_id, b."id" AS brand_id, 1 AS priority
    FROM "vehicles" v2
    JOIN "brands" b
      ON b."tenant_id" = v2."tenant_id"
     AND b."is_vehicle_make" = true
     AND b."normalized_name" = regexp_replace(public.unaccent(upper(v2."make")), '[^A-Z0-9]', '', 'g')
    WHERE v2."make_brand_id" IS NULL
  ) c
  ORDER BY c.vehicle_id, c.priority, c.brand_id
) m
WHERE v."id" = m.vehicle_id
  AND v."make_brand_id" IS NULL;
