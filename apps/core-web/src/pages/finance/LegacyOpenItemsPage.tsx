import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useLegacyOpenItemCustomerOptions,
  useLegacyOpenItemCustomers,
  useLegacyOpenItems,
} from '@/api/useLegacyOpenItems'
import { useAccess } from '@/access/use-access'
import { PageHeader } from '@/components/layout/PageHeader'
import { LegacyOpenItemAging } from '@/components/finance/legacy-open-items-aging'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ALL_CUSTOMERS } from '@/components/finance/legacy-open-items-inputs'
import {
  ExportCsvButton,
  LegacyOpenItemCustomersBody,
  LegacyOpenItemFilters,
  LegacyOpenItemsBody,
  useClampPage,
  useDropUnknownCustomer,
  useLegacyOpenItemFilter,
  useLegacyOpenItemScope,
} from '@/components/finance/legacy-open-items-controls'
import { LegacyOpenItemNoDueDate } from '@/components/finance/legacy-open-items-no-due-date'
import { CloseLegacyStock } from '@/components/finance/legacy-open-items-close'
import { LegacyOpenItemsStand } from '@/components/finance/legacy-open-items-stand'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'

export default function LegacyOpenItemsPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const access = useAccess()
  const state = useLegacyOpenItemFilter()
  const showCustomers = state.view === 'customers'
  const list = useLegacyOpenItems(state.filter, state.page, !showCustomers)
  const customerTotals = useLegacyOpenItemCustomers(state.filter, state.page, showCustomers)
  const active = showCustomers ? customerTotals : list
  const { legalEntities, asOf } = useLegacyOpenItemScope(state.legalEntityId, active.data)
  const hasCustomer = state.customerId !== ALL_CUSTOMERS
  const selected = useLegacyOpenItemCustomerOptions({ customerId: state.customerId }, hasCustomer)
  useDropUnknownCustomer(state.customerId, selected.data)
  useClampPage(state.page, active.isPlaceholderData ? undefined : active.data)
  const listState = {
    isPending: active.isPending,
    isError: active.isError,
    isRetrying: active.isFetching,
    onRetry: () => void active.refetch(),
    page: state.page,
    onPageChange: state.setPage,
    selectedLegalEntity: state.legalEntityId,
  }

  if (access.ready && !canReadLegacyOpenItems(access)) {
    return (
      <Alert>
        <AlertDescription>{t('legacyOpenItems.forbidden')}</AlertDescription>
      </Alert>
    )
  }

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('legacyOpenItems.title')}
        description={asOf ? <LegacyOpenItemsStand asOf={asOf} /> : t('legacyOpenItems.readOnly')}
        actions={
          <div className='flex flex-wrap justify-end gap-2'>
            <CloseLegacyStock access={access} />
            <ExportCsvButton filter={state.filter} hasItems={Boolean(active.data?.items.length)} access={access} />
          </div>
        }
      />
      <LegacyOpenItemFilters state={state} legalEntities={legalEntities} selectedName={selected.data?.options[0]?.customer_name} />
      <LegacyOpenItemAging list={active} active={state.bucket} onChange={state.setBucket} />
      <LegacyOpenItemNoDueDate list={active} active={state.noDueDate} onToggle={state.toggleNoDueDate} />
      <Tabs value={state.view} onValueChange={(value) => state.setView(value === 'customers' ? 'customers' : 'items')}>
        <TabsList>
          <TabsTrigger value='items' className='max-sm:min-h-11'>
            {t('legacyOpenItems.views.items')}
          </TabsTrigger>
          <TabsTrigger value='customers' className='max-sm:min-h-11'>
            {t('legacyOpenItems.views.customers')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value='items' className='mt-4 space-y-4'>
          <LegacyOpenItemsBody data={list.data} sort={state.sort} onSortChange={state.setSort} {...listState} />
        </TabsContent>
        <TabsContent value='customers' className='mt-4 space-y-4'>
          <LegacyOpenItemCustomersBody data={customerTotals.data} {...listState} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
