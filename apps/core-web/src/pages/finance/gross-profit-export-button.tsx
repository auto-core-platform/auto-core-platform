import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { GrossProfitReport } from '@/api/gross-profit'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createGrossProfitExportAction } from '@/features/actions/gross-profit-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { downloadCsv } from '@/lib/csv'
import { serializeGrossProfitCsv } from './gross-profit-csv'

const NOT_LOADED = { loaded: false }

/** CSV of the shown rows: by button, from Strg+K, or by `?action=` once they are loaded. */
export function GrossProfitExportButton({ report }: { report: GrossProfitReport | undefined }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const action = useMemo(() => createGrossProfitExportAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => (report ? { loaded: true } : null), [report])
  const runContext = useMemo(
    () => ({
      exportCsv: () => {
        if (!report) return
        const { from, to } = report.period
        downloadCsv(serializeGrossProfitCsv(report, t), `${t('grossProfit.fileName')}-${from}_${to}.csv`)
      },
    }),
    [report, t],
  )
  useRegistryActionParam(definitions, record, runContext, access)
  usePublishPageActions(definitions, record ?? NOT_LOADED, runContext, access)
  return (
    <RegistryActionButton
      className='min-h-11'
      action={action}
      record={record ?? NOT_LOADED}
      runContext={runContext}
      access={access}
    />
  )
}
