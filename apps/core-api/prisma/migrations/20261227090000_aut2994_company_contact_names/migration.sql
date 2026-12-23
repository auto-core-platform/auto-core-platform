-- AUT-2994: the customer import wrote the company name into first and last name of a company without a contact person.
-- Clear exactly those rows (all three names equal); any other first or last name is a real contact and stays.
-- The predicate reads one row only, so every tenant_id is cleaned on its own data.
UPDATE "customers"
SET "first_name" = '', "last_name" = ''
WHERE "type" = 'COMPANY'
  AND btrim(COALESCE("company_name", '')) <> ''
  AND lower(btrim("first_name")) = lower(btrim("company_name"))
  AND lower(btrim("last_name")) = lower(btrim("company_name"));
