-- AUT-2368: expand-only; marks count entries that were assumed 0 when completing the count.
ALTER TABLE "inventory_count_entries" ADD COLUMN "assumed_zero" BOOLEAN NOT NULL DEFAULT false;
