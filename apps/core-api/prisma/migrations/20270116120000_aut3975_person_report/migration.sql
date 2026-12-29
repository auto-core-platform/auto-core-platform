-- AUT-3975: the per-person KPI evaluation is off (NULL) for every tenant until the owner turns it on.
ALTER TABLE "tenants"
  ADD COLUMN "person_report_enabled_at" TIMESTAMP(3),
  ADD COLUMN "person_report_enabled_by" TEXT,
  ADD COLUMN "person_report_basis" VARCHAR(32);
