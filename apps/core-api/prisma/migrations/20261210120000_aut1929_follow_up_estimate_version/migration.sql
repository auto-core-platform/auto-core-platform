-- AlterEnum
ALTER TYPE "FollowUpSubjectType" ADD VALUE 'ESTIMATE_VERSION';

-- AlterTable
ALTER TABLE "follow_up_entries" ADD COLUMN "workshop_estimate_version_id" TEXT;

-- CreateIndex
CREATE INDEX "follow_up_entries_estimate_version_created_idx" ON "follow_up_entries"("tenant_id", "workshop_estimate_version_id", "created_at");

-- CreateIndex
CREATE INDEX "follow_up_entries_estimate_version_current_idx" ON "follow_up_entries"("tenant_id", "workshop_estimate_version_id", "is_current");

-- One current entry per estimate version; a concurrent second write fails instead of leaving two current entries.
CREATE UNIQUE INDEX "follow_up_entries_one_current_per_estimate_version" ON "follow_up_entries"("tenant_id", "workshop_estimate_version_id") WHERE "is_current" = true;

-- AddForeignKey
ALTER TABLE "follow_up_entries" ADD CONSTRAINT "follow_up_entries_estimate_version_fkey" FOREIGN KEY ("tenant_id", "workshop_estimate_version_id") REFERENCES "workshop_estimate_versions"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
