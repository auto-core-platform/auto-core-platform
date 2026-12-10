-- AUT-1833: account numbers are unique per tenant regardless of case and surrounding whitespace.
-- Existing duplicates are never merged, renamed or deleted, and the migration does not abort:
-- it reports them as a WARNING and creates the index only when no duplicate is left. The
-- service refuses new duplicates either way; the index is the race-proof backstop.
DO $$
DECLARE
  conflicts text;
BEGIN
  SELECT string_agg(
           format('tenant %s: %s (%s vendors)', tenant_id, numbers, cnt),
           E'\n' ORDER BY tenant_id, numbers
         )
    INTO conflicts
    FROM (
      SELECT tenant_id,
             string_agg(account_number || ' = ' || name, ' | ' ORDER BY "createdAt", id) AS numbers,
             count(*) AS cnt
        FROM vendors
       GROUP BY tenant_id, upper(btrim(account_number))
      HAVING count(*) > 1
    ) dup;

  IF conflicts IS NOT NULL THEN
    RAISE WARNING E'AUT-1833: vendors share an account number within a tenant. The unique index vendors_tenant_id_account_number_ci_key was NOT created. Resolve them manually, then create it:\n%', conflicts;
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "vendors_tenant_id_account_number_ci_key"
      ON "vendors" ("tenant_id", upper(btrim("account_number")));
  END IF;
END $$;
