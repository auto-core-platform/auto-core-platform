-- AUT-4737: the payer approval of the order before a phone approval overwrote it, restored on withdrawal.
ALTER TABLE "workshop_estimate_approvals" ADD COLUMN "payer_before" JSONB;
