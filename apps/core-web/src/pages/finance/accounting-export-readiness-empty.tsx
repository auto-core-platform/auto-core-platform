import { useTranslation } from 'react-i18next'
import type { DataTableEmptyState } from '@/components/data-table/data-table-states'
import { useAccess } from '@/access/use-access'
import { createAccountingExportReadinessEmptyActions } from '@/features/actions/accounting-export-readiness-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { formatIsoDateOnly } from '@/lib/format/display'
import { resolvePeriodPreset } from '@/lib/period-presets'
import type { ExportPeriod } from './accounting-export-period'

type EmptyStateSource = {
  period: ExportPeriod
  fiscalYearStartMonth: number | null | undefined
  reason: string
  documentKind: string
  tableState: { globalFilter: string }
  changePeriod: (patch: Partial<ExportPeriod>) => void
  clearReasonAndKind: () => void
  changeSearch: (value: string) => void
  resetToFirstPage: () => void
}

/** Empty-state props of the readiness table plus the reset action shown below it. */
export function useReadinessEmptyState(state: EmptyStateSource, isEmpty: boolean) {
  const hasListFilter = Boolean(state.reason || state.documentKind || state.tableState.globalFilter)
  const emptyPeriodState = useEmptyPeriodState(state.period, state.fiscalYearStartMonth, (next) => {
    state.changePeriod(next)
    state.resetToFirstPage()
  })
  const resetListFilters = () => {
    state.clearReasonAndKind()
    if (state.tableState.globalFilter) state.changeSearch('')
    state.resetToFirstPage()
  }
  return {
    emptyState: hasListFilter ? undefined : emptyPeriodState,
    resetAction: <ResetFiltersAction visible={hasListFilter && isEmpty} onReset={resetListFilters} />,
  }
}

/** Empty list without reason, kind or search: the period itself is empty, so offer the current month. */
function useEmptyPeriodState(
  period: ExportPeriod,
  fiscalYearStartMonth: number | null | undefined,
  onPeriodChange: (period: ExportPeriod) => void,
): DataTableEmptyState {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = createAccountingExportReadinessEmptyActions(t)
  const current = resolvePeriodPreset('currentMonth', new Date(), fiscalYearStartMonth)
  const isCurrent = current.dateFrom === period.dateFrom && current.dateTo === period.dateTo
  return {
    message: t('accountingExportReadiness.emptyPeriod', {
      from: formatIsoDateOnly(period.dateFrom),
      to: formatIsoDateOnly(period.dateTo),
    }),
    action: isCurrent ? undefined : (
      <RegistryActionButton
        className="min-h-11"
        action={actions.currentMonth}
        record={null}
        runContext={{ showCurrentMonth: () => onPeriodChange(current) }}
        access={access}
        showIcon={false}
      />
    ),
  }
}

/** Empty list caused by reason, kind or search: one action clears all three. */
function ResetFiltersAction({ visible, onReset }: { visible: boolean; onReset: () => void }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = createAccountingExportReadinessEmptyActions(t)
  if (!visible) return null
  return (
    <div className="mt-2 flex justify-center">
      <RegistryActionButton
        className="min-h-11"
        action={actions.resetFilters}
        record={null}
        runContext={{ resetFilters: onReset }}
        access={access}
        showIcon={false}
      />
    </div>
  )
}
