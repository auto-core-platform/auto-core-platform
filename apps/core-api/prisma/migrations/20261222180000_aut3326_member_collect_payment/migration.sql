-- AUT-3326: an admin grants a sales member the right to collect cash and card payments.
ALTER TABLE "tenant_members" ADD COLUMN "can_collect_payment" BOOLEAN NOT NULL DEFAULT false;
