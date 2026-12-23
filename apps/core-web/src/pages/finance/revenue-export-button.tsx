import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { RevenueStatement } from '@/api/revenue-statement'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createRevenueExportAction } from '@/features/actions/revenue-actions'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import { downloadCsv } from '@/lib/csv'
import { serializeRevenueCsv } from './revenue-csv'

/** CSV of the shown figures, by button or by `?action=` once they are loaded. */
export function RevenueExportButton({ statement }: { statement: RevenueStatement | undefined }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const action = useMemo(() => createRevenueExportAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(
    () => (statement ? { hasDocuments: statement.documents.length > 0 } : null),
    [statement],
  )
  const runContext = useMemo(
    () => ({
      exportCsv: () => {
        if (!statement) return
        const { from, to } = statement.period
        downloadCsv(serializeRevenueCsv(statement, t), `${t('revenue.fileName')}-${from}_${to}.csv`)
      },
    }),
    [statement, t],
  )
  useRegistryActionParam(definitions, record, runContext, access)
  return (
    <RegistryActionButton
      className='min-h-11'
      action={action}
      record={record ?? { hasDocuments: false }}
      runContext={runContext}
      access={access}
    />
  )
}
