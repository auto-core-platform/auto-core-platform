-- AUT-4368: VAT rate per workshop order line, with a printed reason for 0 %.
ALTER TABLE "workshop_task_line_items"
  ADD COLUMN "tax_rate" DECIMAL(5,2),
  ADD COLUMN "tax_reason" TEXT;

ALTER TABLE "invoice_items" ADD COLUMN "tax_reason" TEXT;

-- Prefill: revenue group of the part (PART) or of the labor / fee default (finance settings),
-- else the standard rate of the country. A group rate the country does not allow is ignored.
-- Country rates mirror SALES_ORDER_ALLOWED_TAX_RATES_BY_COUNTRY and the country packs.
CREATE FUNCTION "workshop_line_default_tax_rate"(
  p_tenant_id TEXT, p_task_id TEXT, p_type TEXT, p_catalog_item_id TEXT
) RETURNS DECIMAL(5,2) AS $$
DECLARE
  v_country TEXT;
  v_rate DECIMAL(5,2);
BEGIN
  SELECT le."country_iso"::TEXT INTO v_country
  FROM "workshop_tasks" t
  JOIN "workshop_orders" o ON o."id" = t."workshop_order_id" AND o."tenant_id" = t."tenant_id"
  JOIN "sites" s ON s."id" = o."site_id" AND s."tenant_id" = o."tenant_id"
  JOIN "legal_entities" le ON le."id" = s."legal_entity_id" AND le."tenant_id" = s."tenant_id"
  WHERE t."id" = p_task_id AND t."tenant_id" = p_tenant_id;

  IF p_type = 'PART' THEN
    SELECT g."tax_rate" INTO v_rate
    FROM "catalog_items" c
    JOIN "revenue_groups" g ON g."id" = c."revenue_group_id" AND g."tenant_id" = c."tenant_id"
    WHERE c."id" = p_catalog_item_id AND c."tenant_id" = p_tenant_id;
  ELSE
    SELECT g."tax_rate" INTO v_rate
    FROM "finance_settings" f
    JOIN "revenue_groups" g ON g."tenant_id" = f."tenant_id" AND g."is_active"
      AND g."id" = CASE p_type
        WHEN 'LABOR' THEN f."default_revenue_group_labor_id"
        WHEN 'FEE' THEN f."default_revenue_group_fee_id"
      END
    WHERE f."tenant_id" = p_tenant_id
    LIMIT 1;
  END IF;

  IF v_country = 'DE' THEN
    RETURN CASE WHEN v_rate IN (19, 7, 0) THEN v_rate ELSE 19 END;
  END IF;
  RETURN CASE WHEN v_rate IN (20, 13, 10, 0) THEN v_rate ELSE 20 END;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE FUNCTION "workshop_line_apply_tax_rate"() RETURNS TRIGGER AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW."tax_rate" IS NULL)
    -- A part request that gets its stock article takes that article's rate.
    OR (TG_OP = 'UPDATE' AND OLD."catalog_item_id" IS NULL AND NEW."catalog_item_id" IS NOT NULL
      AND NEW."tax_rate" IS NOT DISTINCT FROM OLD."tax_rate" AND NEW."tax_reason" IS NULL)
  THEN
    NEW."tax_rate" := "workshop_line_default_tax_rate"(
      NEW."tenant_id", NEW."workshop_task_id", NEW."type"::TEXT, NEW."catalog_item_id");
  END IF;
  -- The gross price wins: the stored net price follows the rate of the line.
  IF NEW."gross_unit_price" IS NOT NULL AND NEW."tax_rate" IS NOT NULL THEN
    NEW."unit_price" := ROUND(NEW."gross_unit_price" / (1 + NEW."tax_rate" / 100), 2);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "workshop_task_line_items_tax_rate"
  BEFORE INSERT OR UPDATE OF "tax_rate", "catalog_item_id", "unit_price", "gross_unit_price"
  ON "workshop_task_line_items"
  FOR EACH ROW EXECUTE FUNCTION "workshop_line_apply_tax_rate"();

-- Open orders get their rates from the prefill rule.
UPDATE "workshop_task_line_items" li
SET "tax_rate" = "workshop_line_default_tax_rate"(
  li."tenant_id", li."workshop_task_id", li."type"::TEXT, li."catalog_item_id")
WHERE NOT EXISTS (
  SELECT 1
  FROM "workshop_tasks" t
  JOIN "invoices" i ON i."workshop_order_id" = t."workshop_order_id" AND i."tenant_id" = t."tenant_id"
  WHERE t."id" = li."workshop_task_id" AND t."tenant_id" = li."tenant_id"
);

-- Lines of invoiced orders keep the rate they were billed at, so a rebill after a credit note can
-- be corrected. Without a linked invoice line they get the standard rate of the country.
UPDATE "workshop_task_line_items" li
SET "tax_rate" = COALESCE(
  (
    SELECT ii."tax_rate" FROM "invoice_items" ii
    JOIN "invoices" i ON i."id" = ii."invoice_id" AND i."tenant_id" = ii."tenant_id"
    WHERE ii."workshop_task_line_item_id" = li."id" AND ii."tenant_id" = li."tenant_id"
    ORDER BY i."createdAt" DESC, ii."id"
    LIMIT 1
  ),
  "workshop_line_default_tax_rate"(li."tenant_id", li."workshop_task_id", 'FREE', NULL)
)
WHERE li."tax_rate" IS NULL;
