-- Expand-only (AUT-3131): folded item name, so "groesser", "grosser" and "größer" are one spelling.
-- Folds like foldSearchText() in src/search/phonetic.ts for the letters listed below (German and common European
-- accents; rarer ones such as ş or ň stay), written with immutable built-ins only so it can be a generated column: no backfill UPDATE, which would fire catalog_items_set_revision and bump every price revision.
ALTER TABLE "catalog_items"
ADD COLUMN "search_key" TEXT GENERATED ALWAYS AS (
  regexp_replace(
    translate(
      replace(replace(replace(replace(replace(replace(replace(
        lower("name"), 'ß', 'ss'), 'ẞ', 'ss'), 'æ', 'ae'), 'Æ', 'ae'), 'œ', 'oe'), 'Œ', 'oe'), 'þ', 'th'),
      'äöüÄÖÜàáâãåèéêëìíîïòóôõùúûýÿçčćñńšśžźżřťďěůőűąęłđðøħı' || U&'\0300\0301\0302\0303\0308\030A\030C\0327',
      'aouaouaaaaaeeeeiiiioooouuuyycccnnsszzzrtdeuouaelddohi'
    ),
    '([aou])e', '\1', 'g'
  )
) STORED;

CREATE INDEX "catalog_items_search_key_trgm_idx" ON "catalog_items" USING GIN ("search_key" gin_trgm_ops);
