-- AUT-3871: the default overrun threshold is 10 % (legal decision 2026-12-20). A value somebody set on purpose stays;
-- no write path existed, so only the old default 15 is moved.
ALTER TABLE "finance_settings" ALTER COLUMN "estimate_overrun_threshold_pct" SET DEFAULT 10;
UPDATE "finance_settings" SET "estimate_overrun_threshold_pct" = 10 WHERE "estimate_overrun_threshold_pct" = 15;
