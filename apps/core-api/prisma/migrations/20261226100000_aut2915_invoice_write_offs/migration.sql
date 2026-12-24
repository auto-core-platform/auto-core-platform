-- AUT-2915: write off a small rest (Skonto or Kleinbetrag) together with a bank allocation.
CREATE TYPE "InvoiceWriteOffReason" AS ENUM ('SKONTO', 'SMALL_AMOUNT');

ALTER TABLE "finance_settings"
  ADD COLUMN "write_off_small_amount_limit" DECIMAL(6,2) NOT NULL DEFAULT 5,
  ADD COLUMN "write_off_skonto_percent_limit" DECIMAL(5,2) NOT NULL DEFAULT 3;

CREATE TABLE "invoice_write_offs" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "invoice_id" TEXT NOT NULL,
  "payment_id" TEXT NOT NULL,
  "site_id" TEXT NOT NULL,
  "legal_entity_id" TEXT NOT NULL,
  "reason" "InvoiceWriteOffReason" NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "net" DECIMAL(10,2) NOT NULL,
  "tax" DECIMAL(10,2) NOT NULL,
  "tax_lines" JSONB NOT NULL,
  "booked_on" DATE NOT NULL,
  "created_by_user_id" TEXT,
  "reversed_on" DATE,
  "exported_at" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoice_write_offs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_write_offs_tenant_id_id_key" ON "invoice_write_offs"("tenant_id", "id");
CREATE UNIQUE INDEX "invoice_write_offs_tenant_id_payment_id_key" ON "invoice_write_offs"("tenant_id", "payment_id");
CREATE INDEX "invoice_write_offs_tenant_id_invoice_id_idx" ON "invoice_write_offs"("tenant_id", "invoice_id");
CREATE INDEX "invoice_write_offs_tenant_id_legal_entity_id_booked_on_idx" ON "invoice_write_offs"("tenant_id", "legal_entity_id", "booked_on");
CREATE INDEX "invoice_write_offs_tenant_id_legal_entity_id_reversed_on_idx" ON "invoice_write_offs"("tenant_id", "legal_entity_id", "reversed_on");

ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_tenant_id_invoice_id_fkey"
  FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_tenant_id_payment_id_fkey"
  FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_tenant_id_site_id_fkey"
  FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_tenant_id_legal_entity_id_fkey"
  FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice_write_offs" ADD CONSTRAINT "invoice_write_offs_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
