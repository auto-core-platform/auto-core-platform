-- AUT-3436: imported public holidays that were removed on purpose stay removed.
ALTER TABLE "sites" ADD COLUMN "holiday_dismissed_dates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
