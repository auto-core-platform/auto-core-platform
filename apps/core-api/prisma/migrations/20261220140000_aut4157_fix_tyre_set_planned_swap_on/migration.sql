-- AUT-4157: derivePlannedSwapOn had WINTER and SUMMER swapped, so sets created without an explicit
-- plannedSwapOn (e.g. Räderwechsel), re-checked-in, checked-out, or season-updated received the
-- opposite season's swap day. Fix active sets (NEW, IN_STORAGE, ON_VEHICLE) whose future
-- planned_swap_on matches their tenant's opposite season swap month/day.
-- Rows that can hold a user-entered date are left alone:
--   * imported sets (CSV date) that were never checked out. The old edit dialog could also have
--     re-derived their date; those cannot be told apart from imported dates and stay unchanged
--   * dates more than one year after the last write, which the derivation cannot produce
-- Scoped per tenant via tenant_id. Data only, no schema change.

UPDATE "tyre_sets" ts
SET "planned_swap_on" = CASE
      WHEN ts."season" = 'SUMMER' THEN
        CASE
          WHEN MAKE_DATE(
                 EXTRACT(YEAR FROM CURRENT_DATE)::int,
                 COALESCE(s."summer_swap_month", 3),
                 LEAST(
                   COALESCE(s."summer_swap_day", 1),
                   EXTRACT(DAY FROM (DATE_TRUNC('month', MAKE_DATE(EXTRACT(YEAR FROM CURRENT_DATE)::int, COALESCE(s."summer_swap_month", 3), 1)) + INTERVAL '1 month - 1 day'))::int
                 )
               ) < CURRENT_DATE
            THEN MAKE_DATE(
                   EXTRACT(YEAR FROM CURRENT_DATE)::int + 1,
                   COALESCE(s."summer_swap_month", 3),
                   LEAST(
                     COALESCE(s."summer_swap_day", 1),
                     EXTRACT(DAY FROM (DATE_TRUNC('month', MAKE_DATE(EXTRACT(YEAR FROM CURRENT_DATE)::int + 1, COALESCE(s."summer_swap_month", 3), 1)) + INTERVAL '1 month - 1 day'))::int
                   )
                 )
          ELSE MAKE_DATE(
                 EXTRACT(YEAR FROM CURRENT_DATE)::int,
                 COALESCE(s."summer_swap_month", 3),
                 LEAST(
                   COALESCE(s."summer_swap_day", 1),
                   EXTRACT(DAY FROM (DATE_TRUNC('month', MAKE_DATE(EXTRACT(YEAR FROM CURRENT_DATE)::int, COALESCE(s."summer_swap_month", 3), 1)) + INTERVAL '1 month - 1 day'))::int
                 )
               )
        END
      WHEN ts."season" = 'WINTER' THEN
        CASE
          WHEN MAKE_DATE(
                 EXTRACT(YEAR FROM CURRENT_DATE)::int,
                 COALESCE(s."winter_swap_month", 10),
                 LEAST(
                   COALESCE(s."winter_swap_day", 1),
                   EXTRACT(DAY FROM (DATE_TRUNC('month', MAKE_DATE(EXTRACT(YEAR FROM CURRENT_DATE)::int, COALESCE(s."winter_swap_month", 10), 1)) + INTERVAL '1 month - 1 day'))::int
                 )
               ) < CURRENT_DATE
            THEN MAKE_DATE(
                   EXTRACT(YEAR FROM CURRENT_DATE)::int + 1,
                   COALESCE(s."winter_swap_month", 10),
                   LEAST(
                     COALESCE(s."winter_swap_day", 1),
                     EXTRACT(DAY FROM (DATE_TRUNC('month', MAKE_DATE(EXTRACT(YEAR FROM CURRENT_DATE)::int + 1, COALESCE(s."winter_swap_month", 10), 1)) + INTERVAL '1 month - 1 day'))::int
                   )
                 )
          ELSE MAKE_DATE(
                 EXTRACT(YEAR FROM CURRENT_DATE)::int,
                 COALESCE(s."winter_swap_month", 10),
                 LEAST(
                   COALESCE(s."winter_swap_day", 1),
                   EXTRACT(DAY FROM (DATE_TRUNC('month', MAKE_DATE(EXTRACT(YEAR FROM CURRENT_DATE)::int, COALESCE(s."winter_swap_month", 10), 1)) + INTERVAL '1 month - 1 day'))::int
                 )
               )
        END
    END,
    "updatedAt" = NOW()
FROM "tenants" t
LEFT JOIN "tyre_storage_settings" s ON s."tenant_id" = t."id"
WHERE ts."tenant_id" = t."id"
  AND ts."status" IN ('NEW', 'IN_STORAGE', 'ON_VEHICLE')
  AND ts."planned_swap_on" IS NOT NULL
  AND ts."planned_swap_on" >= CURRENT_DATE
  AND ts."planned_swap_on" <= (ts."updatedAt" + INTERVAL '1 year')::date
  AND (
    NOT EXISTS (
      SELECT 1 FROM "tyre_set_events" e
      WHERE e."tenant_id" = ts."tenant_id" AND e."tyre_set_id" = ts."id" AND e."event_type" = 'IMPORT_BASELINE'
    )
    OR EXISTS (
      SELECT 1 FROM "tyre_set_events" e
      WHERE e."tenant_id" = ts."tenant_id" AND e."tyre_set_id" = ts."id" AND e."event_type" = 'CHECK_OUT'
    )
  )
  AND (
    COALESCE(s."summer_swap_month", 3) <> COALESCE(s."winter_swap_month", 10)
    OR COALESCE(s."summer_swap_day", 1) <> COALESCE(s."winter_swap_day", 1)
  )
  AND (
    (
      ts."season" = 'SUMMER'
      AND EXTRACT(MONTH FROM ts."planned_swap_on") = COALESCE(s."winter_swap_month", 10)
      AND EXTRACT(DAY FROM ts."planned_swap_on") = COALESCE(s."winter_swap_day", 1)
    )
    OR (
      ts."season" = 'WINTER'
      AND EXTRACT(MONTH FROM ts."planned_swap_on") = COALESCE(s."summer_swap_month", 3)
      AND EXTRACT(DAY FROM ts."planned_swap_on") = COALESCE(s."summer_swap_day", 1)
    )
  );
