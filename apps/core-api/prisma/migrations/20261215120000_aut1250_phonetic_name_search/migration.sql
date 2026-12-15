-- AUT-1250: folded search text (ß/ss, umlaut, accent) and Kölner Phonetik codes for name search.
-- Expand-only: new nullable / defaulted columns, functions, triggers and indexes; nothing is dropped or rewritten.
-- Columns are maintained by BEFORE triggers, so every write path (API, import, seed) keeps them in sync.
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Same folding as foldSearchText() in src/search/phonetic.ts: lower, ß→ss, unaccent, then ae/oe/ue → a/o/u.
CREATE OR REPLACE FUNCTION public.acp_search_fold(input text) RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT regexp_replace(
    lower(public.unaccent(replace(replace(coalesce(input, ''), 'ß', 'ss'), 'ẞ', 'ss'))),
    '([aou])e', '\1', 'g')
$$;

-- Kölner Phonetik of one word; same rules as colognePhonetic() in src/search/phonetic.ts.
CREATE OR REPLACE FUNCTION public.acp_cologne_phonetic(word text) RETURNS text
LANGUAGE plpgsql STABLE PARALLEL SAFE
AS $$
DECLARE
  w text := regexp_replace(public.acp_search_fold(word), '[^a-z]', '', 'g');
  n int := length(w);
  i int;
  c text;
  prev text;
  nxt text;
  raw text := '';
BEGIN
  FOR i IN 1..n LOOP
    c := substr(w, i, 1);
    prev := CASE WHEN i > 1 THEN substr(w, i - 1, 1) ELSE '' END;
    nxt := CASE WHEN i < n THEN substr(w, i + 1, 1) ELSE '' END;
    raw := raw || CASE
      WHEN c IN ('a', 'e', 'i', 'j', 'o', 'u', 'y') THEN '0'
      WHEN c = 'h' THEN ''
      WHEN c = 'b' THEN '1'
      WHEN c = 'p' THEN CASE WHEN nxt = 'h' THEN '3' ELSE '1' END
      WHEN c IN ('d', 't') THEN CASE WHEN nxt IN ('c', 's', 'z') THEN '8' ELSE '2' END
      WHEN c IN ('f', 'v', 'w') THEN '3'
      WHEN c IN ('g', 'k', 'q') THEN '4'
      WHEN c = 'c' THEN CASE
        WHEN i = 1 THEN CASE WHEN nxt IN ('a', 'h', 'k', 'l', 'o', 'q', 'r', 'u', 'x') THEN '4' ELSE '8' END
        WHEN prev IN ('s', 'z') THEN '8'
        WHEN nxt IN ('a', 'h', 'k', 'o', 'q', 'u', 'x') THEN '4'
        ELSE '8' END
      WHEN c = 'x' THEN CASE WHEN prev IN ('c', 'k', 'q') THEN '8' ELSE '48' END
      WHEN c = 'l' THEN '5'
      WHEN c IN ('m', 'n') THEN '6'
      WHEN c = 'r' THEN '7'
      WHEN c IN ('s', 'z') THEN '8'
      ELSE '' END;
  END LOOP;
  raw := regexp_replace(raw, '(.)\1+', '\1', 'g');
  RETURN substr(raw, 1, 1) || replace(substr(raw, 2), '0', '');
END
$$;

-- Distinct codes of every word of the given texts.
CREATE OR REPLACE FUNCTION public.acp_phonetic_codes(VARIADIC texts text[]) RETURNS text[]
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT coalesce(array_agg(DISTINCT s.code), ARRAY[]::text[])
  FROM (
    SELECT public.acp_cologne_phonetic(w) AS code
    FROM unnest(texts) AS t(text),
      LATERAL regexp_split_to_table(public.acp_search_fold(t.text), '[^a-z]+') AS w
    WHERE w <> ''
  ) s
  WHERE s.code <> ''
$$;

ALTER TABLE "customers" ADD COLUMN "search_key" TEXT;
ALTER TABLE "customers" ADD COLUMN "phonetic_codes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "vendors" ADD COLUMN "phonetic_codes" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "employees" ADD COLUMN "phonetic_codes" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE OR REPLACE FUNCTION public.customers_search_columns_sync() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_key := public.acp_search_fold(concat_ws(' ', NEW.first_name, NEW.last_name, NEW.company_name));
  NEW.phonetic_codes := public.acp_phonetic_codes(NEW.first_name, NEW.last_name, NEW.company_name);
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.name_phonetic_codes_sync() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.phonetic_codes := public.acp_phonetic_codes(NEW.name);
  RETURN NEW;
END
$$;

-- Triggers first, backfill second: rows written while the backfill runs are already covered.
CREATE TRIGGER customers_search_columns_sync
  BEFORE INSERT OR UPDATE OF first_name, last_name, company_name ON "customers"
  FOR EACH ROW EXECUTE FUNCTION public.customers_search_columns_sync();
CREATE TRIGGER vendors_phonetic_codes_sync
  BEFORE INSERT OR UPDATE OF name ON "vendors"
  FOR EACH ROW EXECUTE FUNCTION public.name_phonetic_codes_sync();
CREATE TRIGGER employees_phonetic_codes_sync
  BEFORE INSERT OR UPDATE OF name ON "employees"
  FOR EACH ROW EXECUTE FUNCTION public.name_phonetic_codes_sync();

-- Backfill in keyset batches of 5000 rows.
DO $$
DECLARE
  last_id text := '';
  next_id text;
BEGIN
  LOOP
    SELECT max(b.id) INTO next_id FROM (SELECT id FROM "customers" WHERE id > last_id ORDER BY id LIMIT 5000) b;
    EXIT WHEN next_id IS NULL;
    UPDATE "customers"
    SET "search_key" = public.acp_search_fold(concat_ws(' ', first_name, last_name, company_name)),
        "phonetic_codes" = public.acp_phonetic_codes(first_name, last_name, company_name)
    WHERE id > last_id AND id <= next_id;
    last_id := next_id;
  END LOOP;

  last_id := '';
  LOOP
    SELECT max(b.id) INTO next_id FROM (SELECT id FROM "vendors" WHERE id > last_id ORDER BY id LIMIT 5000) b;
    EXIT WHEN next_id IS NULL;
    UPDATE "vendors" SET "phonetic_codes" = public.acp_phonetic_codes(name) WHERE id > last_id AND id <= next_id;
    last_id := next_id;
  END LOOP;

  last_id := '';
  LOOP
    SELECT max(b.id) INTO next_id FROM (SELECT id FROM "employees" WHERE id > last_id ORDER BY id LIMIT 5000) b;
    EXIT WHEN next_id IS NULL;
    UPDATE "employees" SET "phonetic_codes" = public.acp_phonetic_codes(name) WHERE id > last_id AND id <= next_id;
    last_id := next_id;
  END LOOP;
END
$$;

CREATE INDEX "customers_search_key_trgm_idx" ON "customers" USING GIN ("search_key" gin_trgm_ops);
CREATE INDEX "customers_phonetic_codes_idx" ON "customers" USING GIN ("phonetic_codes");
CREATE INDEX "vendors_phonetic_codes_idx" ON "vendors" USING GIN ("phonetic_codes");
CREATE INDEX "employees_phonetic_codes_idx" ON "employees" USING GIN ("phonetic_codes");
