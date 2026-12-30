-- AUT-3886: partial approval of an estimate, per task. Expand-only: new columns with defaults.
ALTER TABLE "workshop_tasks"
  ADD COLUMN "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "customer_declined_at" TIMESTAMP(3);

ALTER TABLE "workshop_estimate_versions"
  ADD COLUMN "declined_task_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "approved_total_gross" DECIMAL(10, 2);
