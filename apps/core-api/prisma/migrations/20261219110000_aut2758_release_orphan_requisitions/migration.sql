-- AUT-2758: a failed order used to leave its requisition behind (REQUISITION reservation OPEN, no purchase order
-- item), hiding the shortage from the queue and blocking picking. Requisition and order are now one transaction;
-- this releases the orphans already left behind so the parts show up as shortages again. Data only, no schema change.

UPDATE "parts_reservations"
SET "status" = 'CANCELLED', "updatedAt" = NOW()
WHERE "kind" = 'REQUISITION'
  AND "status" = 'OPEN'
  AND "purchase_order_item_id" IS NULL
  AND "quantity_consumed" = 0
  AND "quantity_staged" = 0
  AND "quantity_received" = 0;

UPDATE "parts_requisitions" r
SET "status" = 'CANCELLED', "updatedAt" = NOW()
WHERE r."status" = 'DRAFT'
  AND EXISTS (
    SELECT 1 FROM "parts_requisition_lines" l
    JOIN "parts_reservations" p ON p."requisition_line_id" = l."id" AND p."tenant_id" = l."tenant_id"
    WHERE l."requisition_id" = r."id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "parts_requisition_lines" l
    JOIN "parts_reservations" p ON p."requisition_line_id" = l."id" AND p."tenant_id" = l."tenant_id"
    WHERE l."requisition_id" = r."id" AND p."status" <> 'CANCELLED'
  );
