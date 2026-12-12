-- AUT-1501: short free text for the pause reason "OTHER".
ALTER TABLE "labor_entries" ADD COLUMN "pause_note" TEXT;
