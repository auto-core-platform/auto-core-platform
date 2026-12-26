import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRecapitulativeStatement, type RecapitulativeStatementRow } from '@/api/recapitulative-statement'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createRecapitulativeStatementExportAction } from '@/features/actions/recapitulative-statement-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { csvDecimal, serializeCsv } from '@/lib/csv'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatCurrency } from '@/lib/utils'
import { previousMonth } from './recapitulative-statement-month'

const CONTROL = 'h-11 w-full rounded-md border bg-background px-3 text-base md:text-sm'

function StatementTable({ rows }: { rows: RecapitulativeStatementRow[] }) {
  const { t } = useTranslation('finance')
  return (
    <ul className="divide-y rounded-lg border" data-testid="recapitulative-rows">
      {rows.map((row) => (
        <li key={`${row.sellerVatId}|${row.customerVatId}|${row.kind}`} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0">
            <p className="font-medium break-all">{row.customerVatId}</p>
            <p className="text-sm text-muted-foreground">{`${row.customerName} · ${t(`recapitulativeStatement.kind.${row.kind}`)}`}</p>
          </div>
          <span className="font-medium tabular-nums">{formatCurrency(Number(row.netAmount))}</span>
        </li>
      ))}
    </ul>
  )
}

/** The file is made from the rows on screen, nothing is sent or changed. */
function CsvButton({ rows, fileName }: { rows: RecapitulativeStatementRow[]; fileName: string }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const exportCsv = () => {
    const csv = serializeCsv([
      [t('recapitulativeStatement.sellerUid'), t('recapitulativeStatement.customerUid'), t('recapitulativeStatement.customer'), t('recapitulativeStatement.kindLabel'), t('recapitulativeStatement.amount')],
      ...rows.map((row) => [row.sellerVatId, row.customerVatId, row.customerName, t(`recapitulativeStatement.kind.${row.kind}`), csvDecimal(row.netAmount)]),
    ])
    triggerBlobDownload(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }), fileName)
  }
  const action = createRecapitulativeStatementExportAction(t)
  const hasItems = rows.length > 0
  // The palette opens the page first: the export waits for the rows.
  useActionParamOpen(hasItems ? ENTITY_ACTION_IDS.recapitulativeStatementExportCsv : [], () => {
    if (action.isAllowed(access)) exportCsv()
  })
  if (!hasItems) return null
  return (
    <RegistryActionButton
      className="min-h-11"
      variant="outline"
      action={action}
      record={{ hasItems }}
      runContext={{ exportCsv }}
      access={access}
    />
  )
}

export default function RecapitulativeStatementPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const [fromMonth, setFromMonth] = useState(() => previousMonth(new Date()))
  const [toMonth, setToMonth] = useState(fromMonth)
  const statement = useRecapitulativeStatement(fromMonth, toMonth)
  const rows = statement.data ?? []

  return (
    <div className="space-y-4 pb-20 sm:pb-0">
      <PageHeader
        className="mb-0"
        title={t('recapitulativeStatement.title')}
        badge={<InfoHint label={t('recapitulativeStatement.hintLabel')}>{t('recapitulativeStatement.info')}</InfoHint>}
        actions={<CsvButton rows={rows} fileName={`zm-${fromMonth}-${toMonth}.csv`} />}
      />
      <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
        <label className="space-y-1 text-sm">
          <span>{t('recapitulativeStatement.from')}</span>
          <input type="month" className={CONTROL} value={fromMonth} onChange={(event) => setFromMonth(event.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span>{t('recapitulativeStatement.to')}</span>
          <input type="month" className={CONTROL} value={toMonth} onChange={(event) => setToMonth(event.target.value)} />
        </label>
      </div>
      {statement.isError ? (
        <p role="alert" className="text-sm text-destructive">{getErrorMessage(statement.error, t('recapitulativeStatement.failed'))}</p>
      ) : statement.isPending ? null : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('recapitulativeStatement.empty')}</p>
      ) : (
        <StatementTable rows={rows} />
      )}
    </div>
  )
}
