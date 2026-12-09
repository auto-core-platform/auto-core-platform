-- AUT-1356: earliest open instalment due date of a legacy open item, so the overdue
-- filter stays in SQL. Additive; the write-once trigger does not guard this column.
ALTER TABLE "legacy_documents" ADD COLUMN "instalment_due_date" DATE;

UPDATE "legacy_documents" d
SET "instalment_due_date" = (
  SELECT MIN((e ->> 'due_date')::date)
  FROM jsonb_array_elements(d."payload_json" -> 'instalments') AS e
  WHERE (e ->> 'remaining_amount')::numeric > 0
)
WHERE d."doc_type" = 'OPEN_ITEM'
  AND jsonb_typeof(d."payload_json" -> 'instalments') = 'array';
