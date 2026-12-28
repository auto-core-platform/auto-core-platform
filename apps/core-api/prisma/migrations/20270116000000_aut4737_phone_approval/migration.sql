-- AUT-4737: an approval recorded from a phone call on a version that was never sent. Expand-only.
ALTER TABLE "workshop_estimate_approvals" ADD COLUMN "without_send" BOOLEAN NOT NULL DEFAULT false;
