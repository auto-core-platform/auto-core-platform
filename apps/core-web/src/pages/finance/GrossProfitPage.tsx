import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useGrossProfit, type GrossProfitReport } from '@/api/gross-profit'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { GrossProfitExportButton } from './gross-profit-export-button'
import { GrossProfitFilters, useGrossProfitFilter } from './gross-profit-filters'
import { GrossProfitRows } from './gross-profit-rows'

function PeriodLine({ report }: { report: GrossProfitReport }) {
  const { t } = useTranslation('finance')
  const { period, previous_period: previous, imported } = report
  return (
    <div className='text-sm text-muted-foreground'>
      <div className='flex items-center gap-1'>
        <span>
          {t('grossProfit.periods', {
            from: formatIsoDateOnly(period.from),
            to: formatIsoDateOnly(period.to),
            previousFrom: formatIsoDateOnly(previous.from),
            previousTo: formatIsoDateOnly(previous.to),
          })}
        </span>
        <InfoHint label={t('grossProfit.hintLabel')}>{t('grossProfit.calculationHint')}</InfoHint>
      </div>
      {imported.current + imported.previous === 0 ? null : (
        <p>{t('grossProfit.imported', { current: imported.current, previous: imported.previous })}</p>
      )}
    </div>
  )
}

export default function GrossProfitPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const { filter, row, setParam } = useGrossProfitFilter()
  const query = useGrossProfit(filter)

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('grossProfit.title')}
        actions={<GrossProfitExportButton report={query.data} />}
      />
      <GrossProfitFilters filter={filter} report={query.data} onChange={setParam} />
      {query.isError ? (
        <DashboardCardError
          message={getErrorMessage(query.error, t('grossProfit.loadFailed'))}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {!query.data && !query.isError ? <TableSkeleton cols={5} /> : null}
      {query.data ? (
        <>
          <PeriodLine report={query.data} />
          <GrossProfitRows
            report={query.data}
            filter={filter}
            openRow={row}
            onToggle={(next) => setParam('row', next)}
          />
        </>
      ) : null}
    </div>
  )
}
