-- AUT-3143: a part can be deactivated (Stilllegen). NULL = active.
ALTER TABLE "catalog_items" ADD COLUMN "deactivated_at" TIMESTAMP(3);
