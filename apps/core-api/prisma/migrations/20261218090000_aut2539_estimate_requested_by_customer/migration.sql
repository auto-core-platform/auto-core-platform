-- AUT-2539: expand-only; whether the customer asked for the estimate (default true, like the create form).
ALTER TABLE "workshop_estimates" ADD COLUMN "requested_by_customer" BOOLEAN NOT NULL DEFAULT true;
