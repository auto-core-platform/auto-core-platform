-- AUT-2481: the 8 standard Annahme checks are required (OK or Mangel) before "Weiter" and completion.
-- Existing tenants got these items with is_required = FALSE (AUT-563); new tenants are seeded as required.
UPDATE "inspection_template_items" AS item
SET "is_required" = TRUE,
    "updatedAt" = CURRENT_TIMESTAMP
FROM "inspection_templates" AS template
WHERE item."inspection_template_id" = template."id"
  AND item."tenant_id" = template."tenant_id"
  AND template."code" = 'ANNAHME_CHECK'
  AND template."version" = 1
  AND item."code" IN (
    'KEYS_COMPLETE', 'SERVICE_BOOK', 'REGISTRATION_DOC', 'WARNING_TRIANGLE',
    'FIRST_AID_KIT', 'SAFETY_VEST', 'FLOOR_MATS', 'PERSONAL_ITEMS'
  )
  AND item."is_required" = FALSE;
