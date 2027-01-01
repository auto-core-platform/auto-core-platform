-- AUT-4901: who last moved the lock or closing date of a company, and when. Shown beside the state of the month.
-- Empty for changes made before: the history has them, but not by company.
ALTER TABLE "legal_entity_finance_settings" ADD COLUMN "period_changed_at" TIMESTAMP(3);
ALTER TABLE "legal_entity_finance_settings" ADD COLUMN "period_changed_by_user_id" TEXT;
