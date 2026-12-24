import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useRevenueStatement } from '@/api/revenue-statement'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { PageHeader } from '@/components/layout/PageHeader'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { RevenueExportButton } from './revenue-export-button'
import { RevenueFilters, useRevenueFilter } from './revenue-filters'
import { RevenueSections } from './revenue-sections'

function RevenueBody({ isReversed, query }: { isReversed: boolean; query: ReturnType<typeof useRevenueStatement> }) {
  const { t } = useTranslation('finance')
  if (isReversed) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('revenue.reversedPeriod')}
      </p>
    )
  }
  if (query.isError) {
    return (
      <DashboardCardError
        message={getErrorMessage(query.error, t('revenue.loadFailed'))}
        onRetry={() => void query.refetch()}
      />
    )
  }
  return query.data ? <RevenueSections statement={query.data} /> : <TableSkeleton cols={4} />
}

export default function RevenuePage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const { filter, setFilter, isReversed } = useRevenueFilter()
  const query = useRevenueStatement(filter, !isReversed)

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('revenue.title')}
        actions={<RevenueExportButton statement={isReversed ? undefined : query.data} />}
      />
      <RevenueFilters filter={filter} period={query.data?.period} onChange={setFilter} />
      <RevenueBody isReversed={isReversed} query={query} />
    </div>
  )
}
