-- AUT-4694: the next season's storage fee opens only this many weeks after the swap day.
ALTER TABLE "tyre_storage_settings" ADD COLUMN "storage_fee_grace_weeks" INTEGER NOT NULL DEFAULT 6;
