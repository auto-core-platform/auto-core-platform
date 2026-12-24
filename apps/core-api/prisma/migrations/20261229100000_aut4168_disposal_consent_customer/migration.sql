-- AUT-4168: a disposal consent belongs to the customer who gave it. Expand-only.
ALTER TABLE "tyre_set_disposals" ADD COLUMN "consent_customer_id" TEXT;
