-- AUT-2018: optional "preparation" step after a loaner return (additive).
-- Rollback:
--   ALTER TABLE loaner_vehicles DROP COLUMN prepare_after_return;
--   (enum value PREPARATION cannot be dropped; set rows to AVAILABLE first and leave it unused)
ALTER TYPE "LoanerVehicleStatus" ADD VALUE 'PREPARATION';
ALTER TABLE "loaner_vehicles" ADD COLUMN "prepare_after_return" BOOLEAN NOT NULL DEFAULT false;
