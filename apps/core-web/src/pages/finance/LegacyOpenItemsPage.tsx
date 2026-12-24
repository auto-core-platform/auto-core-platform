import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useLegacyOpenItems } from '@/api/useLegacyOpenItems'
import { useAccess } from '@/access/use-access'
import { PageHeader } from '@/components/layout/PageHeader'
import { LegacyOpenItemAging } from '@/components/finance/legacy-open-items-aging'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  ExportCsvButton,
  LegacyOpenItemFilters,
  LegacyOpenItemsBody,
  useClampPage,
  useDropUnknownCustomer,
  useLegacyOpenItemFilter,
} from '@/components/finance/legacy-open-items-controls'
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
  const list = useLegacyOpenItems(state.filter, state.page)
  const asOf = list.data?.as_of
  useDropUnknownCustomer(state.customerId, list.data?.customers)
  useClampPage(state.page, list.isPlaceholderData ? undefined : list.data)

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
            <ExportCsvButton filter={state.filter} hasItems={Boolean(list.data?.items.length)} access={access} />
          </div>
        }
      />
      <LegacyOpenItemFilters state={state} customers={list.data?.customers ?? []} />
      <LegacyOpenItemAging list={list} active={state.bucket} onChange={state.setBucket} />
      <LegacyOpenItemsBody
        sort={state.sort}
        onSortChange={state.setSort}
        data={list.data}
        isPending={list.isPending}
        isError={list.isError}
        isRetrying={list.isFetching}
        onRetry={() => void list.refetch()}
        page={state.page}
        onPageChange={state.setPage}
      />
    </div>
  )
}
