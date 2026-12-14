-- AUT-1651: invoice number series and fiscal lock date per legal entity.
ALTER TABLE "invoice_sequences" ADD COLUMN "legal_entity_id" TEXT;

CREATE TABLE "legal_entity_finance_settings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "invoice_prefix" TEXT NOT NULL DEFAULT 'RE-{YYYY}-',
    "next_invoice_number" INTEGER NOT NULL DEFAULT 1,
    "lock_date" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "legal_entity_finance_settings_pkey" PRIMARY KEY ("id")
);

-- The oldest legal entity of each tenant (the "primary" one) takes over today's tenant-wide state unchanged.
-- Further entities start with their own prefix (RE2-, RE3-, ...) so invoice numbers stay unique per tenant.
INSERT INTO "legal_entity_finance_settings"
  ("id", "tenant_id", "legal_entity_id", "invoice_prefix", "next_invoice_number", "lock_date", "updatedAt")
SELECT
  gen_random_uuid()::text,
  ranked."tenant_id",
  ranked."id",
  CASE WHEN ranked."rank" = 1
    THEN COALESCE(fs."invoice_prefix", 'RE-{YYYY}-')
    ELSE 'RE' || ranked."rank" || '-{YYYY}-' END,
  CASE WHEN ranked."rank" = 1 THEN COALESCE(fs."next_invoice_number", 1) ELSE 1 END,
  fs."lock_date",
  CURRENT_TIMESTAMP
FROM (
  SELECT le."id", le."tenant_id",
         ROW_NUMBER() OVER (PARTITION BY le."tenant_id" ORDER BY le."createdAt", le."id") AS "rank"
  FROM "legal_entities" le
) ranked
LEFT JOIN "finance_settings" fs ON fs."tenant_id" = ranked."tenant_id";

-- Existing counters belong to the primary entity.
UPDATE "invoice_sequences" s
SET "legal_entity_id" = (
  SELECT le."id" FROM "legal_entities" le
  WHERE le."tenant_id" = s."tenant_id"
  ORDER BY le."createdAt", le."id" LIMIT 1
);

-- Every counter belongs to an entity (a tenant that issued invoices has one); a leftover NULL fails the deploy loudly.
ALTER TABLE "invoice_sequences" ALTER COLUMN "legal_entity_id" SET NOT NULL;

DROP INDEX "invoice_sequences_tenant_id_year_key";
CREATE UNIQUE INDEX "invoice_sequences_tenant_id_legal_entity_id_year_key" ON "invoice_sequences"("tenant_id", "legal_entity_id", "year");

CREATE INDEX "legal_entity_finance_settings_tenant_id_idx" ON "legal_entity_finance_settings"("tenant_id");
CREATE UNIQUE INDEX "legal_entity_finance_settings_tenant_id_legal_entity_id_key" ON "legal_entity_finance_settings"("tenant_id", "legal_entity_id");
CREATE UNIQUE INDEX "legal_entity_finance_settings_tenant_id_invoice_prefix_key" ON "legal_entity_finance_settings"("tenant_id", "invoice_prefix");

ALTER TABLE "legal_entity_finance_settings" ADD CONSTRAINT "legal_entity_finance_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_entity_finance_settings" ADD CONSTRAINT "legal_entity_finance_settings_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
