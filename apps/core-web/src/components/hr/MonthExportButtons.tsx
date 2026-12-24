import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { useMonthExportLabels } from '@/components/hr/useMonthExportLabels'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createHrMonthExportActions } from '@/features/actions/hr-actions'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { hasRecord, type MonthEmployeeRow } from '@/pages/hr/month-attendance'
import {
  buildMonthDayCsvRows,
  buildMonthTotalCsvRows,
  getMonthCsvFileName,
  getMonthTotalsCsvFileName,
} from '@/pages/hr/month-attendance-export'

/** The two payroll files: one line per person and day, and the month totals per person (AUT-3015). */
export function MonthExportButtons({ rows, month, today, unavailable }: { rows: MonthEmployeeRow[]; month: string; today: string; unavailable: boolean }) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const { labels, dayHeader, totalsHeader } = useMonthExportLabels()
  const actions = createHrMonthExportActions(t)
  const record = { hasRecords: !unavailable && rows.some((row) => row.days.some(hasRecord)) }
  const runContext = {
    exportDays: () => downloadCsv(serializeCsv(buildMonthDayCsvRows(rows, dayHeader, today, labels)), getMonthCsvFileName(month)),
    exportTotals: () => downloadCsv(serializeCsv(buildMonthTotalCsvRows(rows, totalsHeader)), getMonthTotalsCsvFileName(month)),
  }

  // `?action=<id>` from Cmd+K; waits until the month is loaded.
  useActionParamDispatch((actionId) => {
    const action = Object.values(actions).find((candidate) => candidate.id === actionId)
    if (!action || unavailable || !access.ready) return false
    if (action.isAllowed(access) && action.isEnabled(record)) action.run(record, runContext)
    return true
  })

  return (
    <div className='flex flex-wrap gap-2'>
      <RegistryActionButton className='min-h-11' action={actions.days} record={record} runContext={runContext} access={access} data-testid='month-attendance-export' />
      <RegistryActionButton className='min-h-11' action={actions.totals} record={record} runContext={runContext} access={access} data-testid='month-attendance-export-totals' />
    </div>
  )
}
