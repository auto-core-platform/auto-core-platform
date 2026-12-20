-- AUT-4157: derivePlannedSwapOn had WINTER and SUMMER swapped, so sets created without an explicit
-- plannedSwapOn (e.g. Räderwechsel), re-checked-in, checked-out, or season-updated received the
-- opposite season's swap day. Fix active sets whose planned_swap_on matches their tenant's opposite
-- season swap month/day (automatically derived), leaving manually chosen dates untouched.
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
  AND ts."status" IN ('IN_STORAGE', 'ON_VEHICLE')
  AND ts."planned_swap_on" IS NOT NULL
  AND ts."planned_swap_on" >= CURRENT_DATE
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
