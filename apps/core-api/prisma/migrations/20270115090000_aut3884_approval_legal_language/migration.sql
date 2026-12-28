-- AUT-3884: which language version of the estimate's legal texts the customer confirmed.
ALTER TABLE "workshop_estimate_approvals"
  ADD COLUMN "legal_language" VARCHAR(2),
  ADD COLUMN "legal_translation_version" TEXT,
  ADD COLUMN "legal_translation_sha256" TEXT;
