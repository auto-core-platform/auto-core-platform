-- AUT-4668: the brand belongs to the key of a supplier article number. The brand is the part's brand, so the
-- number is unique per part instead of once per supplier. Every existing row is kept; nothing is rewritten.
-- Numbers that point at several parts of one brand (they differ only by case or surrounding whitespace) are
-- conflicts: they are listed, never resolved here. The price list import refuses such a row and names the parts.
DO $$
DECLARE
  conflict record;
BEGIN
  FOR conflict IN
    SELECT va.tenant_id,
           va.vendor_id,
           ci.brand_id,
           string_agg(format('%s -> %s', va.vendor_article_no, ci.sku), ' | ' ORDER BY va.vendor_article_no, ci.sku) AS links
      FROM vendor_articles va
      JOIN catalog_items ci ON ci.id = va.catalog_item_id
     GROUP BY va.tenant_id, va.vendor_id, ci.brand_id, upper(btrim(va.vendor_article_no))
    HAVING count(DISTINCT va.catalog_item_id) > 1
     ORDER BY va.tenant_id, va.vendor_id
  LOOP
    RAISE WARNING 'AUT-4668 supplier number conflict: tenant %, supplier %, brand %: %',
      conflict.tenant_id, conflict.vendor_id, coalesce(conflict.brand_id::text, 'none'), conflict.links;
  END LOOP;
END $$;

CREATE UNIQUE INDEX "vendor_articles_tenant_id_vendor_id_vendor_article_no_catal_key"
  ON "vendor_articles" ("tenant_id", "vendor_id", "vendor_article_no", "catalog_item_id");

DROP INDEX "vendor_articles_tenant_id_vendor_id_vendor_article_no_key";
