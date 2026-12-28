-- AUT-3642: a scrapped, exported or sold vehicle is retired with a reason instead of staying in lists.
-- CreateEnum
CREATE TYPE "VehicleDecommissionReason" AS ENUM ('SCRAPPED', 'EXPORTED', 'SOLD');

-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN "decommissioned_at" TIMESTAMP(3),
ADD COLUMN "decommission_reason" "VehicleDecommissionReason";
