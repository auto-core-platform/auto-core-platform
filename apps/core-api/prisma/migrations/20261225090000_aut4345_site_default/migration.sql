-- AUT-4345: a tenant's default site is marked instead of being found by the code MAIN.
ALTER TABLE "sites" ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: the oldest active site (a company created by mistake is always younger).
UPDATE "sites" SET "is_default" = true
WHERE "id" IN (
  SELECT DISTINCT ON ("tenant_id") "id" FROM "sites"
  WHERE "is_active"
  ORDER BY "tenant_id", "createdAt", "id"
);

CREATE UNIQUE INDEX "sites_one_default_per_tenant" ON "sites"("tenant_id") WHERE "is_default";
