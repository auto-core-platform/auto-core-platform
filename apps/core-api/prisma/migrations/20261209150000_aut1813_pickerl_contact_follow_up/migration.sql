-- AlterTable
ALTER TABLE "pickerl_contact_logs" ADD COLUMN "note" VARCHAR(500),
ADD COLUMN "follow_up_on" DATE;

-- CreateIndex
CREATE INDEX "idx_pickerl_contact_logs_tenant_follow_up" ON "pickerl_contact_logs"("tenant_id", "follow_up_on");
