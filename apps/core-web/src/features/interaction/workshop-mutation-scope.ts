/** Source files scanned for pilot work-order and mechanic-queue mutation hooks (AUT-894). */
export const WORKSHOP_MUTATION_SOURCE_FILES = [
  'apps/core-web/src/api/workshop.ts',
  'apps/core-web/src/api/workshop/board.ts',
  'apps/core-web/src/api/workshop/car-away.ts',
  'apps/core-web/src/api/workshop/checklist.ts',
  'apps/core-web/src/api/workshop/documents.ts',
  'apps/core-web/src/api/workshop/fee-costs.ts',
  'apps/core-web/src/api/workshop/keys.ts',
  'apps/core-web/src/api/workshop/normalize-order.ts',
  'apps/core-web/src/api/workshop/order-files.ts',
  'apps/core-web/src/api/workshop/order-mutations.ts',
  'apps/core-web/src/api/workshop/orders.ts',
  'apps/core-web/src/api/workshop/payer-approval.ts',
  'apps/core-web/src/api/workshop/payer-change.ts',
  'apps/core-web/src/api/workshop/picking.ts',
  'apps/core-web/src/api/workshop/planner.ts',
  'apps/core-web/src/api/workshop/registration-intake.ts',
  'apps/core-web/src/api/workshop/request.ts',
  'apps/core-web/src/api/workshop/search.ts',
  'apps/core-web/src/api/workshop/tasks.ts',
  'apps/core-web/src/api/workshop-check-in.ts',
  'apps/core-web/src/api/workshop-estimates.ts',
  'apps/core-web/src/api/workshop-part-requests.ts',
  'apps/core-web/src/api/workshop-part-lines.ts',
  'apps/core-web/src/api/workshop-measurements.ts',
  'apps/core-web/src/api/workshop-waiting-tasks.ts',
  'apps/core-web/src/api/mechanic.ts',
  'apps/core-web/src/components/workshop/WorkshopReadyEmailNotice.tsx',
] as const

/** Workshop settings/holidays mutations are out of pilot scope (not work-order/mechanic-queue). */
export const WORKSHOP_MUTATION_HOOKS_EXCLUDED_FROM_PILOT = new Set<string>([
  'useUpdateWorkshopSettings',
  'useCreateWorkshopHoliday',
  'useUpdateWorkshopHoliday',
  'useDeleteWorkshopHoliday',
  'useImportWorkshopHolidays',
])
