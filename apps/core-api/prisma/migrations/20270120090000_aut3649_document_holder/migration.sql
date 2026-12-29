-- AUT-3649: remember the holder of the vehicle when a file was added, to mark it after a holder change.
-- AlterTable
ALTER TABLE "vehicle_documents" ADD COLUMN "holder_customer_id" TEXT;

-- Files added before this column exist only since AUT-4038; they count for the current holder.
UPDATE "vehicle_documents" AS d
SET "holder_customer_id" = v."customer_id"
FROM "vehicles" AS v
WHERE v."tenant_id" = d."tenant_id" AND v."id" = d."vehicle_id";
