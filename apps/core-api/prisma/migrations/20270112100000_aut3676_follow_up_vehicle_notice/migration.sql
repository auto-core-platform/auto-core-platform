-- AlterEnum
ALTER TYPE "FollowUpSubjectType" ADD VALUE 'VEHICLE_NOTICE';

-- AlterTable
ALTER TABLE "follow_up_entries" ADD COLUMN "vehicle_notice_id" TEXT;

-- CreateIndex
CREATE INDEX "follow_up_entries_vehicle_notice_created_idx" ON "follow_up_entries"("tenant_id", "vehicle_notice_id", "created_at");

-- CreateIndex
CREATE INDEX "follow_up_entries_vehicle_notice_current_idx" ON "follow_up_entries"("tenant_id", "vehicle_notice_id", "is_current");

-- One current entry per vehicle notice; a concurrent second write fails instead of leaving two current entries.
CREATE UNIQUE INDEX "follow_up_entries_one_current_per_vehicle_notice" ON "follow_up_entries"("tenant_id", "vehicle_notice_id") WHERE "is_current" = true;

-- AddForeignKey
ALTER TABLE "follow_up_entries" ADD CONSTRAINT "follow_up_entries_vehicle_notice_fkey" FOREIGN KEY ("tenant_id", "vehicle_notice_id") REFERENCES "vehicle_notices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
