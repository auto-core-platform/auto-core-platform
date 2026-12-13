-- AUT-2152: bay names and storage location codes are unique per site regardless of case/whitespace.

-- Fail loudly (listing the offenders) instead of silently merging existing collisions.
DO $$
DECLARE
  collisions text;
BEGIN
  SELECT string_agg(format('bays tenant=%s site=%s name=%s', tenant_id, site_id, k), '; ')
    INTO collisions
  FROM (
    SELECT tenant_id, site_id, lower(btrim(name)) AS k
    FROM "bays"
    GROUP BY tenant_id, site_id, lower(btrim(name))
    HAVING count(*) > 1
  ) c;
  IF collisions IS NOT NULL THEN
    RAISE EXCEPTION 'AUT-2152: duplicate bay names (case/whitespace-insensitive): %', collisions;
  END IF;

  SELECT string_agg(format('storage_locations tenant=%s site=%s code=%s', tenant_id, site_id, k), '; ')
    INTO collisions
  FROM (
    SELECT tenant_id, site_id, upper(btrim(code)) AS k
    FROM "storage_locations"
    GROUP BY tenant_id, site_id, upper(btrim(code))
    HAVING count(*) > 1
  ) c;
  IF collisions IS NOT NULL THEN
    RAISE EXCEPTION 'AUT-2152: duplicate location codes (case/whitespace-insensitive): %', collisions;
  END IF;
END $$;

-- Codes are stored trimmed and upper-case.
UPDATE "storage_locations" SET "code" = upper(btrim("code")) WHERE "code" <> upper(btrim("code"));
UPDATE "bays" SET "name" = btrim("name") WHERE "name" <> btrim("name");

CREATE UNIQUE INDEX "bays_tenant_id_site_id_name_ci_key"
  ON "bays" ("tenant_id", "site_id", lower(btrim("name")));
CREATE UNIQUE INDEX "storage_locations_tenant_id_site_id_code_ci_key"
  ON "storage_locations" ("tenant_id", "site_id", upper("code"));
