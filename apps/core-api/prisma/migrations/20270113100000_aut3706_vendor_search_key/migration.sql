-- AUT-3706: one folded search text per supplier (name, numbers, phones, contacts, VAT ID, address). IBAN is not in it:
-- it is matched on its own column, only for members who may see it.
-- Expand-only: nullable column, functions, trigger and index. Folding is acp_search_fold (AUT-1250).

-- Every value folded, and once more without spaces and punctuation; fields are separated by newlines.
CREATE OR REPLACE FUNCTION public.acp_vendor_search_key(
  name text, account_number text, own_customer_number text, phone text, contacts jsonb,
  vat_id text, street text, zip text, city text
) RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  WITH people AS (
    SELECT c ->> 'name' AS contact_name, c ->> 'phone' AS contact_phone
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(contacts) = 'array' THEN contacts ELSE '[]'::jsonb END) AS c
  ),
  raw_values AS (
    SELECT unnest(ARRAY[name, account_number, own_customer_number, phone, vat_id, street, zip, city]) AS value
    UNION ALL SELECT contact_name FROM people
    UNION ALL SELECT contact_phone FROM people
  ),
  folded AS (
    SELECT public.acp_search_fold(value) AS value FROM raw_values WHERE value IS NOT NULL
  ),
  phone_digits AS (
    SELECT regexp_replace(value, '\D', '', 'g') AS digits
    FROM (SELECT phone AS value UNION ALL SELECT contact_phone FROM people) p
    WHERE value IS NOT NULL
  )
  SELECT concat_ws(E'\n',
    (SELECT string_agg(value, E'\n') FROM folded),
    (SELECT string_agg(regexp_replace(value, '[^a-z0-9]', '', 'g'), E'\n') FROM folded),
    -- National spelling of +43 / 0043 numbers, as normalizePhone() does.
    (SELECT string_agg(regexp_replace(digits, '^(0043|43)', '0'), E'\n') FROM phone_digits)
  )
$$;

ALTER TABLE "vendors" ADD COLUMN "search_key" TEXT;

CREATE OR REPLACE FUNCTION public.vendors_search_key_sync() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_key := public.acp_vendor_search_key(
    NEW.name, NEW.account_number, NEW.own_customer_number, NEW.phone, NEW.contacts,
    NEW.vat_id, NEW.address_street, NEW.address_zip, NEW.address_city);
  RETURN NEW;
END
$$;

-- Trigger first, backfill second: rows written while the backfill runs are already covered.
CREATE TRIGGER vendors_search_key_sync
  BEFORE INSERT OR UPDATE OF name, account_number, own_customer_number, phone, contacts, vat_id,
    address_street, address_zip, address_city ON "vendors"
  FOR EACH ROW EXECUTE FUNCTION public.vendors_search_key_sync();

DO $$
DECLARE
  last_id text := '';
  next_id text;
BEGIN
  LOOP
    SELECT max(b.id) INTO next_id FROM (SELECT id FROM "vendors" WHERE id > last_id ORDER BY id LIMIT 5000) b;
    EXIT WHEN next_id IS NULL;
    UPDATE "vendors"
    SET "search_key" = public.acp_vendor_search_key(
      name, account_number, own_customer_number, phone, contacts, vat_id, address_street, address_zip, address_city)
    WHERE id > last_id AND id <= next_id;
    last_id := next_id;
  END LOOP;
END
$$;

CREATE INDEX "vendors_search_key_trgm_idx" ON "vendors" USING GIN ("search_key" gin_trgm_ops);
