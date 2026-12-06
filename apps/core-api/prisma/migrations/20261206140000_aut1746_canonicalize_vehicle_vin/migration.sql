-- AUT-1746: canonicalize stored vehicle VINs (no whitespace/hyphens, upper case).
DO $$
DECLARE
  collision RECORD;
BEGIN
  SELECT
    tenant_id,
    NULLIF(regexp_replace(upper(vin), '[\s-]', '', 'g'), '') AS normalized_vin,
    string_agg(id::text, ', ' ORDER BY "createdAt", id) AS vehicle_ids
  INTO collision
  FROM vehicles
  WHERE NULLIF(regexp_replace(upper(vin), '[\s-]', '', 'g'), '') IS NOT NULL
  GROUP BY tenant_id, NULLIF(regexp_replace(upper(vin), '[\s-]', '', 'g'), '')
  HAVING count(*) > 1
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'Cannot canonicalize vehicle VIN %. Tenant % has colliding vehicle ids: %',
      collision.normalized_vin,
      collision.tenant_id,
      collision.vehicle_ids;
  END IF;
END $$;

UPDATE vehicles
SET vin = NULLIF(regexp_replace(upper(vin), '[\s-]', '', 'g'), '')
WHERE vin IS NOT NULL
  AND vin IS DISTINCT FROM NULLIF(regexp_replace(upper(vin), '[\s-]', '', 'g'), '');
