-- AUT-1662: compact UID/BIC (strip whitespace, uppercase) like IBAN. Row-wise, keeps each row's tenant_id.
UPDATE "legal_entities"
SET "vat_id" = NULLIF(upper(regexp_replace("vat_id", '\s+', '', 'g')), '')
WHERE "vat_id" IS NOT NULL AND "vat_id" IS DISTINCT FROM NULLIF(upper(regexp_replace("vat_id", '\s+', '', 'g')), '');

UPDATE "legal_entities"
SET "bic" = NULLIF(upper(regexp_replace("bic", '\s+', '', 'g')), '')
WHERE "bic" IS NOT NULL AND "bic" IS DISTINCT FROM NULLIF(upper(regexp_replace("bic", '\s+', '', 'g')), '');
