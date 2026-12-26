-- AUT-4311: customers of one tenant may share an email address; a normal index replaces the unique one.
DROP INDEX "customers_tenant_id_email_key";
CREATE INDEX "customers_tenant_id_email_idx" ON "customers"("tenant_id", "email");
