-- AUT-1973: the KPI report types invoice lines only via invoice_items.workshop_task_line_item_id.
-- Invoices issued before 20261110210000_aut965 have no link. Backfill it once, so the report
-- needs no text matching at runtime: same tenant and workshop order, same catalog item,
-- description and quantity, and only when exactly one workshop line and one invoice line match.
WITH candidates AS (
  SELECT
    ii.id AS invoice_item_id,
    wli.id AS line_id,
    COUNT(*) OVER (PARTITION BY ii.id) AS lines_per_invoice_item,
    COUNT(*) OVER (PARTITION BY wli.id) AS invoice_items_per_line
  FROM "invoice_items" ii
  JOIN "invoices" inv
    ON inv."id" = ii."invoice_id" AND inv."tenant_id" = ii."tenant_id"
  JOIN "workshop_tasks" wt
    ON wt."workshop_order_id" = inv."workshop_order_id" AND wt."tenant_id" = inv."tenant_id"
  JOIN "workshop_task_line_items" wli
    ON wli."workshop_task_id" = wt."id" AND wli."tenant_id" = wt."tenant_id"
  WHERE ii."workshop_task_line_item_id" IS NULL
    AND inv."workshop_order_id" IS NOT NULL
    AND wli."catalog_item_id" IS NOT DISTINCT FROM ii."catalog_item_id"
    AND wli."description" = ii."description"
    AND wli."quantity" = ii."quantity"
)
UPDATE "invoice_items" ii
SET "workshop_task_line_item_id" = c.line_id
FROM candidates c
WHERE ii."id" = c.invoice_item_id
  AND c.lines_per_invoice_item = 1
  AND c.invoice_items_per_line = 1;
