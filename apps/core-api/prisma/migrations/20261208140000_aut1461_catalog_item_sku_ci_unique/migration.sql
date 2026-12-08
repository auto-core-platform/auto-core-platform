-- AUT-1461: part numbers are unique per tenant regardless of case and surrounding whitespace.
-- Existing duplicates are never merged or renamed silently: the migration aborts and lists them.
DO $$
DECLARE
  conflicts text;
BEGIN
  SELECT string_agg(
           format('tenant %s: %s', tenant_id, skus),
           E'\n' ORDER BY tenant_id, skus
         )
    INTO conflicts
    FROM (
      SELECT tenant_id,
             string_agg(sku, ' | ' ORDER BY sku) AS skus
        FROM catalog_items
       GROUP BY tenant_id, upper(btrim(sku))
      HAVING count(*) > 1
    ) dup;

  IF conflicts IS NOT NULL THEN
    RAISE EXCEPTION E'AUT-1461: catalog_items contains SKUs that differ only by case or surrounding whitespace. Resolve them manually, then re-run:\n%', conflicts;
  END IF;
END $$;

CREATE UNIQUE INDEX "catalog_items_tenant_id_sku_ci_key"
  ON "catalog_items" ("tenant_id", upper(btrim("sku")));
