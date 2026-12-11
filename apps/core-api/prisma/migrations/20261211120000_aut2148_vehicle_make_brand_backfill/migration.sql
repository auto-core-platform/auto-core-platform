-- AUT-2148: one-off link of existing vehicles to the tenant brand master (name or alias). Data only, no schema change.
UPDATE "vehicles" v
SET "make_brand_id" = m.brand_id
FROM (
  SELECT DISTINCT ON (v2."id") v2."id" AS vehicle_id, b."id" AS brand_id
  FROM "vehicles" v2
  JOIN "brands" b
    ON b."tenant_id" = v2."tenant_id"
   AND b."is_vehicle_make" = true
  LEFT JOIN "vehicle_make_aliases" a
    ON a."tenant_id" = b."tenant_id"
   AND a."brand_id" = b."id"
  WHERE v2."make_brand_id" IS NULL
    AND regexp_replace(public.unaccent(upper(v2."make")), '[^A-Z0-9]', '', 'g') <> ''
    AND regexp_replace(public.unaccent(upper(v2."make")), '[^A-Z0-9]', '', 'g')
        IN (b."normalized_name", a."alias_normalized")
  ORDER BY v2."id", b."id"
) m
WHERE v."id" = m.vehicle_id
  AND v."make_brand_id" IS NULL;
