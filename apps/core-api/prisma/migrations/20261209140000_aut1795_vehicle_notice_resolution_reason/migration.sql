-- Expand-only (AUT-1795): reason and note when a notice is dismissed or done without an order; existing rows keep NULL.
CREATE TYPE "VehicleNoticeResolutionReason" AS ENUM ('OTHER_DEALER', 'VEHICLE_SOLD', 'NOT_AFFECTED', 'CUSTOMER_DECLINED', 'OTHER');
ALTER TABLE "vehicle_notices" ADD COLUMN "resolution_reason" "VehicleNoticeResolutionReason",
ADD COLUMN "resolution_note" TEXT;
