-- AUT-4345: a tenant's default site is marked instead of being found by the code MAIN.
ALTER TABLE "sites" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: the oldest active site, but a site that looks automatically created ranks
-- last (it can be the older one: reading a schedule before setup created it first).
-- Pattern: the only site MAIN of an AT company named like the tenant, without company data.
UPDATE "sites" SET "is_default" = true
WHERE "id" IN (
  SELECT DISTINCT ON (s."tenant_id") s."id"
  FROM "sites" s
  JOIN "legal_entities" le ON le."id" = s."legal_entity_id"
  JOIN "tenants" t ON t."id" = s."tenant_id"
  WHERE s."is_active"
  ORDER BY
    s."tenant_id",
    -- false sorts before true
    (
      s."code" = 'MAIN'
      AND le."country_iso" = 'AT'
      AND le."name" = t."name"
      AND le."address_street" IS NULL
      AND le."tax_number" IS NULL
      AND le."vat_id" IS NULL
      AND le."iban" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "sites" sibling
        WHERE sibling."legal_entity_id" = le."id" AND sibling."id" <> s."id"
      )
    ),
    s."createdAt",
    s."id"
);

CREATE UNIQUE INDEX "sites_one_default_per_tenant" ON "sites"("tenant_id") WHERE "is_default";
