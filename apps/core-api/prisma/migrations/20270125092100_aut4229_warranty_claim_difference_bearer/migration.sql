-- AUT-4229: who bears the part of a claim the manufacturer does not pay.
ALTER TABLE "warranty_claims" ADD COLUMN "difference_bearer" "CostBearer";

-- A PDF archived before this change says "Genehmigt" for a partial approval: render it again.
UPDATE "warranty_claims" SET "pdf_generated_at" = NULL
WHERE "approved_amount_net" < "claimed_amount_net";
