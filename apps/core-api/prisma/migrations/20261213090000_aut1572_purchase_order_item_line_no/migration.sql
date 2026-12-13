-- AUT-1572: stable line position on purchase orders; existing lines numbered by creation order.
ALTER TABLE "purchase_order_items" ADD COLUMN "line_no" INTEGER NOT NULL DEFAULT 0;

UPDATE "purchase_order_items" AS i
SET "line_no" = r.rn
FROM (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "purchase_order_id" ORDER BY "createdAt", "id") - 1 AS rn
  FROM "purchase_order_items"
) AS r
WHERE i."id" = r."id";

CREATE INDEX "purchase_order_items_purchase_order_id_line_no_idx" ON "purchase_order_items"("purchase_order_id", "line_no");
