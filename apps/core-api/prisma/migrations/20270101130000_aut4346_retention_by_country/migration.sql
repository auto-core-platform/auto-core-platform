-- AUT-4346: retention follows the legal entity's country and the document type (ADR-0059). Imported
-- documents were all stored with "document year + 7". AT stays 7. DE: vouchers 8, business letters 6.
-- Without a legal entity the longest period applies: vouchers 8, business letters 7.

BEGIN;

-- legacy_documents is write-once; only this recalculation may change retain_until.
ALTER TABLE "legacy_documents" DISABLE TRIGGER legacy_documents_write_once;

UPDATE "legacy_documents" d
SET "retain_until" = make_date(
  EXTRACT(YEAR FROM d."doc_date")::int + CASE
    WHEN d."doc_type" IN ('INVOICE', 'CREDIT_MEMO', 'OPEN_ITEM') THEN 8
    WHEN EXISTS (
      SELECT 1 FROM "legal_entities" e
      WHERE e."tenant_id" = d."tenant_id" AND e."id" = d."legal_entity_id"
    ) THEN 6
    ELSE 7
  END,
  12,
  31
)
WHERE NOT EXISTS (
  SELECT 1 FROM "legal_entities" e
  WHERE e."tenant_id" = d."tenant_id" AND e."id" = d."legal_entity_id" AND e."country_iso" = 'AT'
);

ALTER TABLE "legacy_documents" ENABLE TRIGGER legacy_documents_write_once;

-- Sent estimates of invoiced orders had "year + 7" (never converted ones have + 3 and stay). Their
-- signature evidence is deleted once retain_until has passed, so DE moves to + 8.
UPDATE "workshop_estimate_versions" v
SET "retain_until" = v."retain_until" + INTERVAL '1 year'
FROM "workshop_estimates" w
JOIN "sites" s ON s."tenant_id" = w."tenant_id" AND s."id" = w."site_id"
JOIN "legal_entities" e ON e."tenant_id" = s."tenant_id" AND e."id" = s."legal_entity_id"
WHERE w."tenant_id" = v."tenant_id"
  AND w."id" = v."estimate_id"
  AND e."country_iso" = 'DE'
  AND v."retain_until" IS NOT NULL
  AND v."sent_at" IS NOT NULL
  AND EXTRACT(YEAR FROM v."retain_until")
    - EXTRACT(YEAR FROM (v."sent_at" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Vienna') = 7;

COMMIT;
