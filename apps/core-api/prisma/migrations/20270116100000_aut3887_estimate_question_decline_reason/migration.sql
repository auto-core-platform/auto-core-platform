-- AUT-3887: customer questions and optional decline reason on the estimate approval link. Expand-only: a new enum,
-- nullable columns, an index and a foreign key.
CREATE TYPE "EstimateDeclineReason" AS ENUM ('TOO_EXPENSIVE', 'LATER', 'ELSEWHERE');

ALTER TABLE "workshop_estimate_approvals"
  ADD COLUMN "decline_reason" "EstimateDeclineReason",
  ADD COLUMN "decline_comment" VARCHAR(500);

ALTER TABLE "staff_tasks" ADD COLUMN "workshop_estimate_version_id" TEXT;

CREATE INDEX "staff_tasks_estimate_version_idx" ON "staff_tasks"("tenant_id", "workshop_estimate_version_id");

ALTER TABLE "staff_tasks"
  ADD CONSTRAINT "staff_tasks_estimate_version_fkey"
  FOREIGN KEY ("tenant_id", "workshop_estimate_version_id")
  REFERENCES "workshop_estimate_versions"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
