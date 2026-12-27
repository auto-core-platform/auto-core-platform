-- AUT-3368: sale to walk-in customers without customer data.
ALTER TABLE "customers" ADD COLUMN "is_walk_in" BOOLEAN NOT NULL DEFAULT false;
-- One system customer per tenant.
CREATE UNIQUE INDEX "customers_walk_in_tenant_key" ON "customers"("tenant_id") WHERE "is_walk_in";
ALTER TABLE "legal_entities" ADD COLUMN "small_amount_invoice_limit" DECIMAL(10,2);
