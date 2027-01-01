-- AUT-4885: a supplier credit books on the account of a cost type, like a bill line. Existing credits keep NULL and
-- derive it from their bill or return; "chosen" marks a pick of the user, which may be "no cost type".
ALTER TABLE "vendor_credit_notes" ADD COLUMN "cost_type" "PurchaseCostType";
ALTER TABLE "vendor_credit_notes" ADD COLUMN "cost_type_chosen" BOOLEAN NOT NULL DEFAULT false;
