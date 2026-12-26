-- AUT-4656: the warranty claim is linked per invoice line, so one invoice can carry several claims.
ALTER TABLE "invoice_items" ADD COLUMN "warranty_claim_id" TEXT;
ALTER TABLE "invoices" ADD COLUMN "claim_group" TEXT;

CREATE INDEX "invoice_items_tenant_id_warranty_claim_id_idx" ON "invoice_items"("tenant_id", "warranty_claim_id");
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_tenant_id_warranty_claim_id_fkey"
  FOREIGN KEY ("tenant_id", "warranty_claim_id") REFERENCES "warranty_claims"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- "One invoice per claim" allows one open draft per claim group of a payer; without it claim_group stays null.
DROP INDEX "invoices_order_bearer_payer_round_draft_key";
CREATE UNIQUE INDEX "invoices_order_bearer_payer_claim_round_draft_key"
  ON "invoices" ("tenant_id", "workshop_order_id", "cost_bearer", "customer_id", "billing_round", (COALESCE("claim_group", '')))
  WHERE "status" = 'DRAFT';

-- Backfill, only where unambiguous: lines of warranty and goodwill invoices whose order line is in exactly one
-- claim. Customer invoices and issued documents (snapshot, PDF) stay as they are.
UPDATE "invoice_items" AS item
SET "warranty_claim_id" = claim."warranty_claim_id"
FROM "invoices" AS invoice,
  (
    SELECT "tenant_id", "workshop_task_line_item_id", MIN("warranty_claim_id") AS "warranty_claim_id"
    FROM "warranty_claim_lines"
    GROUP BY "tenant_id", "workshop_task_line_item_id"
    HAVING COUNT(DISTINCT "warranty_claim_id") = 1
  ) AS claim
WHERE invoice."id" = item."invoice_id"
  AND invoice."tenant_id" = item."tenant_id"
  AND invoice."cost_bearer" IN ('WARRANTY', 'GOODWILL')
  AND claim."tenant_id" = item."tenant_id"
  AND claim."workshop_task_line_item_id" = item."workshop_task_line_item_id";
