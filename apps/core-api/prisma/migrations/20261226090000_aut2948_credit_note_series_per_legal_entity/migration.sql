-- AUT-2948: credit note number series and prefix per legal entity.
ALTER TABLE "legal_entity_finance_settings" ADD COLUMN "credit_note_prefix" TEXT NOT NULL DEFAULT 'GS-{YYYY}-';

-- Tenants that already issued credit notes keep the CN- circle: the primary (oldest) entity unchanged, further
-- entities CN2-, CN3-, ... . Tenants without credit notes get the new default GS- (GS2-, ...).
UPDATE "legal_entity_finance_settings" s
SET "credit_note_prefix" =
  (CASE WHEN EXISTS (SELECT 1 FROM "credit_note_sequences" c WHERE c."tenant_id" = s."tenant_id")
     THEN 'CN' ELSE 'GS' END)
  || (CASE WHEN ranked."rank" = 1 THEN '' ELSE ranked."rank"::text END)
  || '-{YYYY}-'
FROM (
  SELECT le."id", le."tenant_id",
         ROW_NUMBER() OVER (PARTITION BY le."tenant_id" ORDER BY le."createdAt", le."id") AS "rank"
  FROM "legal_entities" le
) ranked
WHERE ranked."id" = s."legal_entity_id" AND ranked."tenant_id" = s."tenant_id";

CREATE UNIQUE INDEX "legal_entity_finance_settings_tenant_id_credit_note_prefix_key" ON "legal_entity_finance_settings"("tenant_id", "credit_note_prefix");

-- The running counters belong to the primary entity, which keeps counting where the shared circle stands.
ALTER TABLE "credit_note_sequences" ADD COLUMN "legal_entity_id" TEXT;

UPDATE "credit_note_sequences" s
SET "legal_entity_id" = (
  SELECT le."id" FROM "legal_entities" le
  WHERE le."tenant_id" = s."tenant_id"
  ORDER BY le."createdAt", le."id" LIMIT 1
);

-- Every counter belongs to an entity (a credit note needs one); a leftover NULL fails the deploy loudly.
ALTER TABLE "credit_note_sequences" ALTER COLUMN "legal_entity_id" SET NOT NULL;

DROP INDEX "credit_note_sequences_tenant_id_year_key";
CREATE UNIQUE INDEX "credit_note_sequences_tenant_id_legal_entity_id_year_key" ON "credit_note_sequences"("tenant_id", "legal_entity_id", "year");
