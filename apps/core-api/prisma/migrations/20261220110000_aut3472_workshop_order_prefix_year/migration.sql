-- AUT-3472: workshop order prefix uses {YYYY} like all other documents; the counter restarts each year.
ALTER TABLE "finance_settings" ADD COLUMN "workshop_order_sequence_year" INTEGER NOT NULL DEFAULT 0;

-- Only values of the form WO-<year>-: keep the running counter for that year, then switch to the placeholder.
UPDATE "finance_settings"
SET "workshop_order_sequence_year" = substring("workshop_order_prefix" from 4 for 4)::INTEGER,
    "workshop_order_prefix" = 'WO-{YYYY}-'
WHERE "workshop_order_prefix" ~ '^WO-[0-9]{4}-$';
