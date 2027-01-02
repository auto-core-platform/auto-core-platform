-- AUT-4231: optional "submit by" and "follow up on" days of a warranty/goodwill claim.
ALTER TABLE "warranty_claims"
  ADD COLUMN "submit_by_date" DATE,
  ADD COLUMN "follow_up_date" DATE;
