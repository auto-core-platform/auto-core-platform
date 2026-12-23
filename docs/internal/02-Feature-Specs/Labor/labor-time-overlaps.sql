-- AUT-4329: stored labor standard times that overlap (one vehicle could match both).
-- Read-only report; nothing is changed. Same operation, make, model, intersecting
-- years, and the same engine or one without engine. Make is compared without case,
-- spaces and hyphens; aliases such as VW / Volkswagen are not folded together.
SELECT a.tenant_id,
       o.code AS operation_code,
       a.make,
       a.model,
       a.id AS fitment_a,
       a.year_from AS year_from_a,
       a.year_to AS year_to_a,
       a.engine_code AS engine_a,
       a.standard_aw AS standard_aw_a,
       b.id AS fitment_b,
       b.year_from AS year_from_b,
       b.year_to AS year_to_b,
       b.engine_code AS engine_b,
       b.standard_aw AS standard_aw_b
FROM labor_fitments a
JOIN labor_fitments b
  ON b.tenant_id = a.tenant_id
 AND b.labor_operation_id = a.labor_operation_id
 AND b.id > a.id
 AND regexp_replace(lower(b.make), '[\s-]', '', 'g') = regexp_replace(lower(a.make), '[\s-]', '', 'g')
 AND lower(trim(b.model)) = lower(trim(a.model))
 AND COALESCE(a.year_from, 0) <= COALESCE(b.year_to, 9999)
 AND COALESCE(b.year_from, 0) <= COALESCE(a.year_to, 9999)
 AND (
   COALESCE(trim(a.engine_code), '') = ''
   OR COALESCE(trim(b.engine_code), '') = ''
   OR lower(trim(a.engine_code)) = lower(trim(b.engine_code))
 )
JOIN labor_operations o
  ON o.tenant_id = a.tenant_id AND o.id = a.labor_operation_id
WHERE a.standard_aw IS NOT NULL
  AND b.standard_aw IS NOT NULL
ORDER BY a.tenant_id, o.code, a.make, a.model;
