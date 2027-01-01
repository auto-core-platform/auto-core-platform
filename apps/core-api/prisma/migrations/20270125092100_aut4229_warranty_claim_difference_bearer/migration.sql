-- AUT-4229: who bears the part of a claim the manufacturer does not pay.
ALTER TABLE "warranty_claims" ADD COLUMN "difference_bearer" "CostBearer";
