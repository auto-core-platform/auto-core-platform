import { useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useInventoryValue, type InventoryValueFilter } from '@/api/inventory-value'
import { InventoryValueExportButton } from '@/components/inventory/InventoryValueExportButton'
import { InventoryValueFilterBar } from '@/components/inventory/InventoryValueFilterBar'
import { InventoryValueTable } from '@/components/inventory/InventoryValueTable'
import { InventoryValueTotals } from '@/components/inventory/InventoryValueTotals'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { parseInventoryValueFilter, withInventoryValueFilter } from '@/features/inventory/inventory-value-filter'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { viennaToday } from '@/lib/remaining-days'

/** Stock value at a Stichtag (AUT-3146), read only. */
export default function InventoryValuePage() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const access = useAccess()
  const [searchParams, setSearchParams] = useSearchParams()
  const query = searchParams.toString()
  const filter = useMemo(() => parseInventoryValueFilter(new URLSearchParams(query)), [query])
  // A future date is not requested: today's report keeps the filters filled and the page says why.
  const isFutureDate = filter.date !== undefined && filter.date > viennaToday()
  const report = useInventoryValue(isFutureDate ? { ...filter, date: undefined } : filter)
  const shown = isFutureDate ? undefined : report.data
  const setFilter = (next: InventoryValueFilter) => setSearchParams((previous) => withInventoryValueFilter(previous, next))

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('value.title')}
        badge={
          <InfoHint label={t('value.pageHintLabel')} data-testid='inventory-value-hint'>
            {t('value.pageHint')}
          </InfoHint>
        }
        actions={<InventoryValueExportButton report={shown} access={access} />}
      />
      <InventoryValueFilterBar filter={filter} report={report.data} onChange={setFilter} />
      {isFutureDate ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('value.futureDate')}
        </p>
      ) : report.isError ? (
        <p role='alert' className='text-sm text-destructive'>
          {getErrorMessage(report.error, t('value.loadFailed'))}
        </p>
      ) : report.data ? (
        <>
          <InventoryValueTotals report={report.data} />
          <InventoryValueTable key={query} rows={report.data.rows} />
        </>
      ) : (
        <TableSkeleton cols={4} />
      )}
    </div>
  )
}
