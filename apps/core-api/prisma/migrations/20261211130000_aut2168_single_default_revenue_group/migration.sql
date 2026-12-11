-- Keep only the oldest default revenue group per tenant, then enforce one.
UPDATE "revenue_groups" rg
SET "is_default" = false
WHERE rg."is_default" = true
  AND EXISTS (
    SELECT 1 FROM "revenue_groups" o
    WHERE o."tenant_id" = rg."tenant_id" AND o."is_default" = true AND o."id" < rg."id"
  );

CREATE UNIQUE INDEX "revenue_groups_one_default_per_tenant"
  ON "revenue_groups" ("tenant_id") WHERE "is_default" = true;
