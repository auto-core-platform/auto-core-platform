-- AUT-1085: the business decides which accounting members may approve dunning notices.
ALTER TABLE "tenant_members" ADD COLUMN "can_approve_dunning" BOOLEAN NOT NULL DEFAULT false;
