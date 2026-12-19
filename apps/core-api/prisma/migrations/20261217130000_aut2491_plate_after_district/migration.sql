-- Expand-only (AUT-2491): plate without the district prefix and separators ("W-QA24B" -> "QA24B"),
-- so Ctrl+K finds "QA24" / "QA24B" as prefix. btree only (no trigram index, no contains search).
-- text_pattern_ops lets LIKE 'abc%' use the index under any collation.
ALTER TABLE "vehicles"
ADD COLUMN "plate_after_district" TEXT GENERATED ALWAYS AS (
  NULLIF(
    UPPER(
      REGEXP_REPLACE(
        REGEXP_REPLACE("plate", '^[^ \t\n\r\f\v\u00a0\ufeff.0-9-]{1,3}[ \t\n\r\f\v\u00a0\ufeff.-]+', ''),
        '[ \t\n\r\f\v\u00a0\ufeff.-]+', '', 'g'
      )
    ),
    ''
  )
) STORED;

CREATE INDEX "vehicles_tenant_id_plate_after_district_idx"
ON "vehicles"("tenant_id", "plate_after_district" text_pattern_ops);
