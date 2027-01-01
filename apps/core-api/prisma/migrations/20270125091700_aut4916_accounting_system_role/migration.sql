-- AUT-4916 / ADR-0034 rollout 2b: marker for the backfill that assigns the system role ACCOUNTING.
-- Existing tenants stay NULL (backfill pending). New tenants get the default: every member write assigns the role.
-- Shadow data only, authorization still reads the legacy role. After this revision is deployed, run
-- `npm run db:backfill:shadow-roles --workspace=core-api` (QA first, production only with approval).
ALTER TABLE "tenants" ADD COLUMN "roles_accounting_done_at" TIMESTAMP(3);
ALTER TABLE "tenants" ALTER COLUMN "roles_accounting_done_at" SET DEFAULT CURRENT_TIMESTAMP;
