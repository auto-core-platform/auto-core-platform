-- Expand-only (AUT-2050): item_no without separators for the pick list search ("bp1014" finds "BP-1014").
ALTER TABLE "workshop_task_line_items"
ADD COLUMN "item_no_search" TEXT GENERATED ALWAYS AS (
  regexp_replace("item_no", '[^A-Za-z0-9]', '', 'g')
) STORED;

CREATE INDEX "workshop_task_line_items_item_no_search_trgm_idx" ON "workshop_task_line_items" USING GIN ("item_no_search" gin_trgm_ops);
