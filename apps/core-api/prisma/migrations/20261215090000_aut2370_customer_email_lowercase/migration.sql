-- AUT-2370: customer emails are stored lower-case. Rows without a case-insensitive twin in the same tenant are
-- normalised; rows that collide are left untouched so no data is lost and the unique index cannot fail.
-- Review the remaining conflicts (to be merged by hand) with:
--   SELECT tenant_id, lower(email) AS email, count(*), array_agg(id)
--   FROM customers WHERE email IS NOT NULL
--   GROUP BY tenant_id, lower(email) HAVING count(*) > 1;
UPDATE "customers" c
SET "email" = lower(c."email")
WHERE c."email" IS NOT NULL
  AND c."email" <> lower(c."email")
  AND NOT EXISTS (
    SELECT 1 FROM "customers" o
    WHERE o."tenant_id" = c."tenant_id"
      AND o."id" <> c."id"
      AND lower(o."email") = lower(c."email")
  );
