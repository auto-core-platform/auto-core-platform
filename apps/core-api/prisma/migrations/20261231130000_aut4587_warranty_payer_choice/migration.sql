-- AUT-4587: payer per company, payer chosen per task, customers marked as possible payers.
ALTER TABLE "customers" ADD COLUMN "is_warranty_payer" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "workshop_tasks" ADD COLUMN "payer_customer_id" TEXT;
ALTER TABLE "workshop_tasks" ADD CONSTRAINT "workshop_tasks_tenant_id_payer_customer_id_fkey"
  FOREIGN KEY ("tenant_id", "payer_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "workshop_tasks_tenant_id_payer_customer_id_idx" ON "workshop_tasks"("tenant_id", "payer_customer_id");

ALTER TABLE "cost_bearer_payers" ADD COLUMN "legal_entity_id" TEXT;
ALTER TABLE "cost_bearer_payers" ADD CONSTRAINT "cost_bearer_payers_tenant_id_legal_entity_id_fkey"
  FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One payer per (cost bearer, brand or all, company or all). Existing rows have no company.
DROP INDEX "cost_bearer_payers_default_key";
DROP INDEX "cost_bearer_payers_brand_key";
CREATE UNIQUE INDEX "cost_bearer_payers_default_key"
  ON "cost_bearer_payers" ("tenant_id", "cost_bearer") WHERE "brand_id" IS NULL AND "legal_entity_id" IS NULL;
CREATE UNIQUE INDEX "cost_bearer_payers_brand_key"
  ON "cost_bearer_payers" ("tenant_id", "cost_bearer", "brand_id") WHERE "brand_id" IS NOT NULL AND "legal_entity_id" IS NULL;
CREATE UNIQUE INDEX "cost_bearer_payers_company_key"
  ON "cost_bearer_payers" ("tenant_id", "cost_bearer", "legal_entity_id") WHERE "brand_id" IS NULL AND "legal_entity_id" IS NOT NULL;
CREATE UNIQUE INDEX "cost_bearer_payers_company_brand_key"
  ON "cost_bearer_payers" ("tenant_id", "cost_bearer", "brand_id", "legal_entity_id") WHERE "brand_id" IS NOT NULL AND "legal_entity_id" IS NOT NULL;
