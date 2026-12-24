import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DataTableEmptyState } from '@/components/data-table/data-table-states'
import { useAccess } from '@/access/use-access'
import { createAccountingExportReadinessEmptyActions } from '@/features/actions/accounting-export-readiness-actions'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { formatIsoDateOnly } from '@/lib/format/display'
import { resolvePeriodPreset } from '@/lib/period-presets'
import type { ExportPeriod } from './accounting-export-period'

type EmptyStateSource = {
  period: ExportPeriod
  fiscalYearStartMonth: number | null | undefined
  status: string
  reason: string
  documentKind: string
  exportStatus: string
  tableState: { globalFilter: string }
  changePeriod: (patch: Partial<ExportPeriod>) => void
  clearListFilters: () => void
  changeSearch: (value: string) => void
  resetToFirstPage: () => void
}

/** Empty-state props of the readiness table plus the reset action shown below it; also runs the Cmd+K `?action=` links. */
export function useReadinessEmptyState(state: EmptyStateSource, isEmpty: boolean) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = createAccountingExportReadinessEmptyActions(t)
  const hasListFilter = Boolean(
    state.status || state.reason || state.documentKind || state.exportStatus || state.tableState.globalFilter,
  )
  const current = resolvePeriodPreset('currentMonth', new Date(), state.fiscalYearStartMonth)
  const isCurrent = current.dateFrom === state.period.dateFrom && current.dateTo === state.period.dateTo
  const showCurrentMonth = () => {
    state.changePeriod(current)
    state.resetToFirstPage()
  }
  const resetFilters = () => {
    state.clearListFilters()
    if (state.tableState.globalFilter) state.changeSearch('')
    state.resetToFirstPage()
  }
  // The link's `?action=` leaves the URL first; the action runs after that render, so both URL updates keep their changes.
  const [pendingId, setPendingId] = useState<string | null>(null)
  useActionParamDispatch((actionId) => {
    if (actionId !== actions.currentMonth.id && actionId !== actions.resetFilters.id) return false
    setPendingId(actionId)
    return true
  })
  const handlers = useRef({ showCurrentMonth, resetFilters })
  useEffect(() => {
    handlers.current = { showCurrentMonth, resetFilters }
  })
  useEffect(() => {
    if (!pendingId) return
    setPendingId(null)
    if (pendingId === actions.currentMonth.id) handlers.current.showCurrentMonth()
    else handlers.current.resetFilters()
  }, [pendingId, actions.currentMonth.id])

  const emptyPeriodState: DataTableEmptyState = {
    message: t('accountingExportReadiness.emptyPeriod', {
      from: formatIsoDateOnly(state.period.dateFrom),
      to: formatIsoDateOnly(state.period.dateTo),
    }),
    action: isCurrent ? undefined : (
      <RegistryActionButton
        className="min-h-11"
        action={actions.currentMonth}
        record={{}}
        runContext={{ showCurrentMonth }}
        access={access}
        showIcon={false}
      />
    ),
  }
  return {
    emptyState: hasListFilter ? undefined : emptyPeriodState,
    resetAction:
      hasListFilter && isEmpty ? (
        <div className="mt-2 flex justify-center">
          <RegistryActionButton
            className="min-h-11"
            action={actions.resetFilters}
            record={{}}
            runContext={{ resetFilters }}
            access={access}
            showIcon={false}
          />
        </div>
      ) : null,
  }
}
