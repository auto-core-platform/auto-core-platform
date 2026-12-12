-- AUT-2099: storage fee per season (settings) and the season a set's fee was billed for.
ALTER TABLE "tyre_storage_settings" ADD COLUMN "storage_fee_cents" INTEGER,
ADD COLUMN "storage_fee_description" TEXT;

ALTER TABLE "tyre_sets" ADD COLUMN "storage_fee_period" VARCHAR(8);
