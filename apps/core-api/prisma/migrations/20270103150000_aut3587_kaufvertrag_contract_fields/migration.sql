-- AUT-3587: contract facts the Kaufvertrag prints, entered on the vehicle sale. Expand only.
ALTER TABLE "vehicle_sales"
  ADD COLUMN "known_defects" TEXT,
  ADD COLUMN "shortening_reason" TEXT,
  ADD COLUMN "warranty_excluded" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "eu_warranty_notice_shown" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "previous_owner_count" INTEGER,
  ADD COLUMN "handover_items" TEXT,
  ADD COLUMN "payment_method_note" TEXT,
  ADD COLUMN "payment_terms_note" TEXT,
  ADD COLUMN "oral_promises" TEXT,
  ADD COLUMN "kaufvertrag_signing_facts" JSONB;
