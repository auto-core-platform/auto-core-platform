-- AUT-4234: a claim filed again names the rejected claim it was copied from.
ALTER TABLE "warranty_claims" ADD COLUMN "refiled_from_claim_id" TEXT;

CREATE UNIQUE INDEX "warranty_claims_tenant_id_refiled_from_claim_id_key"
  ON "warranty_claims"("tenant_id", "refiled_from_claim_id");

ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_tenant_id_refiled_from_claim_id_fkey"
  FOREIGN KEY ("tenant_id", "refiled_from_claim_id") REFERENCES "warranty_claims"("tenant_id", "id")
  ON DELETE NO ACTION ON UPDATE CASCADE;
