-- AUT-636: keep source facts on the set and record one import baseline.
ALTER TYPE "TyreSetEventType" ADD VALUE IF NOT EXISTS 'IMPORT_BASELINE';

ALTER TABLE "tyre_sets" ADD COLUMN "last_change_on" DATE;
ALTER TABLE "tyre_sets" ADD COLUMN "positions_json" JSONB;
