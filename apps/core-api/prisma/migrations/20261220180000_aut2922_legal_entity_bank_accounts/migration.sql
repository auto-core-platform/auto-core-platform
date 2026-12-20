-- AUT-2922: additional receiving accounts per legal entity. Expand-only: one new table.
-- The main account stays legal_entities.iban (invoices); an IBAN belongs to one legal entity per tenant.
CREATE TABLE "legal_entity_bank_accounts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "iban" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_entity_bank_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "legal_entity_bank_accounts_tenant_id_id_key" ON "legal_entity_bank_accounts"("tenant_id", "id");
CREATE UNIQUE INDEX "legal_entity_bank_accounts_tenant_id_iban_key" ON "legal_entity_bank_accounts"("tenant_id", "iban");
CREATE INDEX "legal_entity_bank_accounts_tenant_id_legal_entity_id_idx" ON "legal_entity_bank_accounts"("tenant_id", "legal_entity_id");

ALTER TABLE "legal_entity_bank_accounts" ADD CONSTRAINT "legal_entity_bank_accounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "legal_entity_bank_accounts" ADD CONSTRAINT "legal_entity_bank_accounts_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
