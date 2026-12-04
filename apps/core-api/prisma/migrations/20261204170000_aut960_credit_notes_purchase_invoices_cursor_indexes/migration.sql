-- AUT-960: additive B-tree indexes for the ADR-0035 credit note and incoming bill cursor sorts.

CREATE INDEX IF NOT EXISTS "credit_notes_tenant_id_site_id_createdAt_id_idx"
  ON "credit_notes" ("tenant_id", "site_id", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "purchase_invoices_tenant_id_due_date_id_idx"
  ON "purchase_invoices" ("tenant_id", "due_date", "id");
