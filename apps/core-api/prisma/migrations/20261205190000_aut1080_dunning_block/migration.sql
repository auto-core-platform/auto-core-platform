-- AUT-1080: dunning block (Mahnsperre) and invoice dunning state in separate tables; no column on "invoices".

CREATE TYPE "DunningBlockReason" AS ENUM ('COMPLAINT', 'INSTALMENT_AGREEMENT', 'OTHER');

-- Feature flag, off for every existing tenant.
ALTER TABLE "finance_settings" ADD COLUMN "dunning_enabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "invoice_dunning_states" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "current_level" INTEGER NOT NULL DEFAULT 0,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "block_reason" "DunningBlockReason",
    "block_until" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_dunning_states_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "customer_dunning_blocks" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "reason" "DunningBlockReason" NOT NULL,
    "block_until" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_dunning_blocks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_dunning_states_tenant_id_id_key" ON "invoice_dunning_states"("tenant_id", "id");
CREATE UNIQUE INDEX "invoice_dunning_states_tenant_id_invoice_id_key" ON "invoice_dunning_states"("tenant_id", "invoice_id");
CREATE UNIQUE INDEX "customer_dunning_blocks_tenant_id_id_key" ON "customer_dunning_blocks"("tenant_id", "id");
CREATE UNIQUE INDEX "customer_dunning_blocks_tenant_id_customer_id_key" ON "customer_dunning_blocks"("tenant_id", "customer_id");

ALTER TABLE "invoice_dunning_states" ADD CONSTRAINT "invoice_dunning_states_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_dunning_states" ADD CONSTRAINT "invoice_dunning_states_tenant_id_invoice_id_fkey"
  FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_dunning_blocks" ADD CONSTRAINT "customer_dunning_blocks_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_dunning_blocks" ADD CONSTRAINT "customer_dunning_blocks_tenant_id_customer_id_fkey"
  FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
