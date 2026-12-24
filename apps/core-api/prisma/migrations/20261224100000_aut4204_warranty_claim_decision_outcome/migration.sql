-- AUT-4204: keep the OEM decision of a warranty claim after it is closed.
ALTER TABLE "warranty_claims" ADD COLUMN "decision_outcome" "WarrantyClaimStatus";

-- Claims that are still APPROVED or REJECTED carry their decision in the status.
UPDATE "warranty_claims"
SET "decision_outcome" = "status"
WHERE "status" IN ('APPROVED', 'REJECTED');
