import { useCallback, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { useReceivablesSummary } from '@/api/receivables'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { PageHeader } from '@/components/layout/PageHeader'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { OpenCustomerAdvances } from '@/components/finance/open-customer-advances'
import { OpenVehicleDeposits } from '@/components/finance/open-vehicle-deposits'
import { ReceivablesExportButton } from '@/components/finance/receivables-export'
import { ReceivablesFilterBar } from '@/components/finance/receivables-filter-bar'
import { ReceivablesSummaryHeader } from '@/components/finance/receivables-summary'
import { ReceivableCustomersTable, ReceivableInvoicesTable } from '@/components/finance/receivables-tables'
import { useDataTableUrl } from '@/hooks/use-data-table-url'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { canReadReceivables } from '@/lib/receivables-access'
import {
  parseReceivablesFilter,
  parseReceivablesTab,
  withReceivablesFilter,
  type ReceivablesFilter,
  type ReceivablesTab,
} from '@/lib/receivables-filter'

/** Table state of the other tab does not carry over (the customer list has its own sort). */
function withoutTableState(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const key of ['sortField', 'sortDirection', 'page', 'pageSize']) next.delete(key)
  return next
}

export default function ReceivablesPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const access = useAccess()
  const session = useAuthSession().data
  const [searchParams, setSearchParams] = useSearchParams()
  const { updateSearch } = useDataTableUrl()
  const filter = parseReceivablesFilter(searchParams)
  const tab = parseReceivablesTab(searchParams)
  const summary = useReceivablesSummary(filter, canReadReceivables(access))
  const showBankLink = session?.bankReconciliationEnabled === true && can(access, 'bank_reconciliation.read')

  const setFilter = useCallback(
    (next: ReceivablesFilter) => setSearchParams((previous) => withReceivablesFilter(previous, next)),
    [setSearchParams],
  )
  // Through the table's URL writer: both write after a pause, and neither may drop what the other has just written.
  const setSearch = useCallback(
    (search: string | undefined) =>
      updateSearch((current) => ({
        next: withReceivablesFilter(current, { ...parseReceivablesFilter(current), search }),
        replace: true,
      })),
    [updateSearch],
  )
  const setTab = (next: ReceivablesTab) =>
    setSearchParams((previous) => {
      const params = withoutTableState(previous)
      if (next === 'customers') params.set('tab', 'customers')
      else params.delete('tab')
      return params
    })
  const openCustomerInvoices = (customerId: string) =>
    setSearchParams((previous) => {
      const params = withoutTableState(withReceivablesFilter(previous, { ...filter, customerId }))
      params.delete('tab')
      return params
    })

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('receivables.title')}
        description={
          <>
            {summary.data ? <p>{t('receivables.asOf', { date: formatDateShort(summary.data.referenceDate) })}</p> : null}
            {/* A site or company filter narrows the sums, so "all sites" would be wrong then. */}
            {filter.siteId || filter.legalEntityId ? null : <ListSiteScopeNote />}
          </>
        }
        actions={
          <>
            {showBankLink ? (
              <Button asChild variant='outline' className='min-h-11'>
                <Link to={APP_ROUTE_PATHS.bankReconciliation}>{t('receivables.bankLink')}</Link>
              </Button>
            ) : null}
            <ReceivablesExportButton filter={filter} hasItems={(summary.data?.invoiceCount ?? 0) > 0} access={access} />
          </>
        }
      />
      <ReceivablesSummaryHeader
        summary={summary.data}
        isPending={summary.isPending}
        isError={summary.isError}
        activeBucket={filter.bucket}
        onBucketChange={(bucket) => setFilter({ ...filter, bucket })}
      />
      <OpenVehicleDeposits />
      <OpenCustomerAdvances />
      <ReceivablesFilterBar filter={filter} onChange={setFilter} onSearchChange={setSearch} />
      <Tabs value={tab} onValueChange={(value) => setTab(value === 'customers' ? 'customers' : 'invoices')}>
        <TabsList>
          <TabsTrigger value='invoices' className='max-sm:min-h-11'>
            {t('receivables.tabs.invoices')}
          </TabsTrigger>
          <TabsTrigger value='customers' className='max-sm:min-h-11'>
            {t('receivables.tabs.customers')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value='invoices' className='mt-4'>
          {tab === 'invoices' ? <ReceivableInvoicesTable filter={filter} /> : null}
        </TabsContent>
        <TabsContent value='customers' className='mt-4'>
          {tab === 'customers' ? (
            <ReceivableCustomersTable filter={filter} onOpenCustomerInvoices={openCustomerInvoices} />
          ) : null}
        </TabsContent>
      </Tabs>
    </div>
  )
}
