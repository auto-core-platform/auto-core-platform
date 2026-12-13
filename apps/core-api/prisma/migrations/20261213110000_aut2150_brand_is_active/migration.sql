-- AUT-2150: brands can be deactivated (hidden from pickers) instead of deleted.
ALTER TABLE "brands" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;
