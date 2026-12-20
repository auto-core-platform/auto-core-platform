-- AUT-2882: incoming bills store their legal entity for the accounting export.
ALTER TABLE "purchase_invoices" ADD COLUMN "legal_entity_id" TEXT;

CREATE INDEX "purchase_invoices_tenant_id_legal_entity_id_idx"
  ON "purchase_invoices"("tenant_id", "legal_entity_id");

ALTER TABLE "purchase_invoices"
  ADD CONSTRAINT "purchase_invoices_tenant_id_legal_entity_id_fkey"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "legal_entities"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing bills: assign automatically when the tenant has exactly one legal entity.
UPDATE "purchase_invoices" pi
SET "legal_entity_id" = le."id"
FROM "legal_entities" le
WHERE le."tenant_id" = pi."tenant_id"
  AND pi."legal_entity_id" IS NULL
  AND (
    SELECT COUNT(*) FROM "legal_entities" other
    WHERE other."tenant_id" = pi."tenant_id"
  ) = 1;
