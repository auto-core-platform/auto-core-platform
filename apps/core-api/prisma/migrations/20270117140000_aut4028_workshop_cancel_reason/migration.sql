-- AUT-4028: cancel reason, author and what is needed to take a cancellation back.
-- CreateEnum
CREATE TYPE "WorkshopCancelReason" AS ENUM ('CUSTOMER_CANCELLED', 'NO_SHOW', 'DUPLICATE', 'OTHER');

-- AlterTable
ALTER TABLE "workshop_orders"
ADD COLUMN     "cancel_note" VARCHAR(500),
ADD COLUMN     "cancel_reason" "WorkshopCancelReason",
ADD COLUMN     "cancel_round" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cancel_snapshot" JSONB,
ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "cancelled_by" TEXT;
