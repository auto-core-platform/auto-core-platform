-- AUT-3283: "Rest stornieren" after a partial delivery left the whole job reservation "ordered" on the cancelled
-- purchase order, so the missing parts never reached the parts demand again. One-time cleanup, data only: a slice
-- without delivery is released, a partly delivered one shrinks to the delivery. Every join is tenant-scoped.

CREATE TEMPORARY TABLE "aut3283_stuck" AS
SELECT p."id",
       p."tenant_id",
       p."requisition_line_id",
       GREATEST(p."quantity_received", p."quantity_consumed" + p."quantity_returned" + p."quantity_staged") AS "kept"
FROM "parts_reservations" p
JOIN "purchase_order_items" i ON i."id" = p."purchase_order_item_id" AND i."tenant_id" = p."tenant_id"
JOIN "purchase_orders" o ON o."id" = i."purchase_order_id" AND o."tenant_id" = i."tenant_id"
WHERE p."kind" = 'REQUISITION'
  AND (
    p."status" IN ('OPEN', 'ORDERED')
    -- STAGED: a part of the delivery was issued while the rest was still on order.
    OR (
      p."status" = 'STAGED'
      AND GREATEST(p."quantity_received", p."quantity_consumed" + p."quantity_returned" + p."quantity_staged") < p."quantity"
    )
  )
  AND o."status" = 'CANCELLED';

UPDATE "parts_reservations" p
SET "status" = 'CANCELLED', "purchase_order_item_id" = NULL, "detached_at" = NOW(), "updatedAt" = NOW()
FROM "aut3283_stuck" s
WHERE p."id" = s."id" AND p."tenant_id" = s."tenant_id" AND s."kept" = 0;

UPDATE "parts_reservations" p
SET "quantity" = LEAST(p."quantity", s."kept"),
    "status" = CASE
      WHEN p."quantity_staged" > 0 THEN 'STAGED'
      WHEN p."quantity_consumed" > 0 THEN 'FULFILLED'
      WHEN p."quantity_returned" > 0 THEN 'CANCELLED'
      ELSE 'STAGED'
    END::"PartsReservationStatus",
    "updatedAt" = NOW()
FROM "aut3283_stuck" s
WHERE p."id" = s."id" AND p."tenant_id" = s."tenant_id" AND s."kept" > 0;

-- Same rules as deriveRequisitionStatus, for the requisitions of the changed slices only.
WITH "affected" AS (
  SELECT DISTINCT l."requisition_id", l."tenant_id"
  FROM "aut3283_stuck" s
  JOIN "parts_requisition_lines" l ON l."id" = s."requisition_line_id" AND l."tenant_id" = s."tenant_id"
), "summary" AS (
  SELECT a."requisition_id",
         a."tenant_id",
         bool_and(p."status" = 'CANCELLED') AS "all_cancelled",
         bool_or(p."status" = 'FULFILLED') AS "has_fulfilled",
         bool_or(
           p."status" IN ('OPEN', 'ORDERED', 'STAGED')
           AND (p."quantity" - p."quantity_consumed" - p."quantity_returned" > 0 OR p."quantity_staged" > 0)
         ) AS "has_active",
         bool_or(p."status" IN ('ORDERED', 'STAGED')) AS "has_sent"
  FROM "affected" a
  JOIN "parts_requisition_lines" l ON l."requisition_id" = a."requisition_id" AND l."tenant_id" = a."tenant_id"
  JOIN "parts_reservations" p ON p."requisition_line_id" = l."id" AND p."tenant_id" = l."tenant_id"
  GROUP BY a."requisition_id", a."tenant_id"
)
UPDATE "parts_requisitions" r
SET "status" = CASE
      WHEN s."all_cancelled" THEN 'CANCELLED'
      WHEN s."has_active" AND (s."has_fulfilled" OR s."has_sent") THEN 'ORDERED'
      WHEN s."has_active" THEN 'DRAFT'
      WHEN s."has_fulfilled" THEN 'COMPLETED'
      ELSE 'DRAFT'
    END::"PartsRequisitionStatus",
    "updatedAt" = NOW()
FROM "summary" s
WHERE r."id" = s."requisition_id"
  AND r."tenant_id" = s."tenant_id"
  AND r."status" NOT IN ('CANCELLED', 'COMPLETED');

DROP TABLE "aut3283_stuck";
