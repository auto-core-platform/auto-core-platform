-- The table is new in the same release (AUT-3916) and therefore empty.
ALTER TABLE "workshop_check_in_addenda" ADD COLUMN "content_sha256" CHAR(64) NOT NULL;
