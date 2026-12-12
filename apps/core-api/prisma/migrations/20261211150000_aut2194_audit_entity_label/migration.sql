-- AUT-2194: human-readable record name on audit rows, so the log can be searched by customer name / document number.
ALTER TABLE "audit_logs" ADD COLUMN "entity_label" TEXT;

-- Backfill existing rows from the current record (best effort; later renames are not reflected in old rows).
UPDATE "audit_logs" a SET "entity_label" = COALESCE(NULLIF(BTRIM(c."company_name"), ''), c."first_name" || ' ' || c."last_name")
FROM "customers" c WHERE a."entity_type" = 'Customer' AND a."entity_id" = c."id" AND a."tenant_id" = c."tenant_id";
UPDATE "audit_logs" a SET "entity_label" = i."invoice_number"
FROM "invoices" i WHERE a."entity_type" = 'Invoice' AND a."entity_id" = i."id" AND a."tenant_id" = i."tenant_id" AND i."invoice_number" IS NOT NULL;
UPDATE "audit_logs" a SET "entity_label" = COALESCE(NULLIF(v."plate", ''), v."make" || ' ' || v."model")
FROM "vehicles" v WHERE a."entity_type" = 'Vehicle' AND a."entity_id" = v."id" AND a."tenant_id" = v."tenant_id";
UPDATE "audit_logs" a SET "entity_label" = v."name"
FROM "vendors" v WHERE a."entity_type" = 'Vendor' AND a."entity_id" = v."id" AND a."tenant_id" = v."tenant_id";
UPDATE "audit_logs" a SET "entity_label" = s."order_number"
FROM "sales_orders" s WHERE a."entity_type" = 'SalesOrder' AND a."entity_id" = s."id" AND a."tenant_id" = s."tenant_id";
UPDATE "audit_logs" a SET "entity_label" = w."order_number"
FROM "workshop_orders" w WHERE a."entity_type" = 'WorkshopOrder' AND a."entity_id" = w."id" AND a."tenant_id" = w."tenant_id";
