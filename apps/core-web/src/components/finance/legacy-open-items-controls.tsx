import type { Access } from '@/access/access'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchLegacyOpenItemsCsv, type LegacyOpenItemFilter } from '@/api/useLegacyOpenItems'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createLegacyOpenItemsExportAction } from '@/features/actions/legacy-open-item-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  ALL_CUSTOMERS,
  LegacyOpenItemCustomerCombobox,
  LegacyOpenItemSearchInput,
} from '@/components/finance/legacy-open-items-inputs'
import { LegacyOpenItemsCards, LegacyOpenItemsTable } from '@/components/finance/legacy-open-items-parts'
import type { LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { triggerBlobDownload } from '@/lib/download'
import { formatCurrency } from '@/lib/utils'

const SEARCH_DEBOUNCE_MS = 300

export function useLegacyOpenItemFilter() {
  const [overdueOnly, setOverdueOnlyState] = useState(false)
  const [customerId, setCustomerIdState] = useState(ALL_CUSTOMERS)
  const [searchInput, setSearchInputState] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => {
    if (searchInput.trim() === search) return
    const timer = setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, search])
  const filter: LegacyOpenItemFilter = {
    overdue: overdueOnly,
    customerId: customerId === ALL_CUSTOMERS ? undefined : customerId,
    search: search || undefined,
  }
  return {
    filter,
    page,
    setPage,
    overdueOnly,
    setOverdueOnly: (update: (value: boolean) => boolean) => {
      setOverdueOnlyState(update)
      setPage(1)
    },
    searchInput,
    setSearchInput: setSearchInputState,
    customerId,
    setCustomerId: (value: string) => {
      setCustomerIdState(value)
      setPage(1)
    },
  }
}

/** Runs the CSV download of the whole filtered snapshot (not just the visible page). */
export function useLegacyOpenItemsExport(filter: LegacyOpenItemFilter) {
  const { t } = useTranslation('finance')
  const [isExporting, setIsExporting] = useState(false)
  const exportCsv = async () => {
    setIsExporting(true)
    try {
      triggerBlobDownload(await fetchLegacyOpenItemsCsv(filter), 'legacy-open-items.csv')
    } catch {
      toast.error(t('legacyOpenItems.exportFailed'))
    } finally {
      setIsExporting(false)
    }
  }
  return { exportCsv, isExporting }
}

export function ExportCsvButton({
  filter,
  hasItems,
  access,
}: {
  filter: LegacyOpenItemFilter
  hasItems: boolean
  access: Access
}) {
  const { t } = useTranslation('finance')
  const { exportCsv, isExporting } = useLegacyOpenItemsExport(filter)
  const action = createLegacyOpenItemsExportAction(t)
  useActionParamOpen(ENTITY_ACTION_IDS.legacyOpenItemsExportCsv, () => {
    if (action.isAllowed(access)) void exportCsv()
  })
  return (
    <RegistryActionButton
      className='min-h-11'
      action={action}
      record={{ hasItems }}
      runContext={{ exportCsv }}
      access={access}
      loading={isExporting}
    />
  )
}

type FilterState = ReturnType<typeof useLegacyOpenItemFilter>

export function LegacyOpenItemFilters({
  state,
  customers,
}: {
  state: FilterState
  customers: LegacyOpenItemList['customers']
}) {
  const { t } = useTranslation('finance')
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Button
        variant={state.overdueOnly ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={state.overdueOnly}
        onClick={() => state.setOverdueOnly((value) => !value)}
      >
        {t('legacyOpenItems.overdueOnly')}
      </Button>
      <LegacyOpenItemSearchInput value={state.searchInput} onChange={state.setSearchInput} />
      <LegacyOpenItemCustomerCombobox value={state.customerId} onChange={state.setCustomerId} customers={customers} />
    </div>
  )
}

function LegacyOpenItemsPager({
  data,
  page,
  onPageChange,
}: {
  data: LegacyOpenItemList
  page: number
  onPageChange: (page: number) => void
}) {
  const { t } = useTranslation('finance')
  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  if (pages === 1) return null
  return (
    <nav className='flex items-center justify-between gap-2' aria-label={t('legacyOpenItems.pageOf', { page, pages })}>
      <Button variant='outline' className='min-h-11' disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
        {t('legacyOpenItems.previousPage')}
      </Button>
      <span className='text-sm text-muted-foreground' data-testid='legacy-open-items-page'>
        {t('legacyOpenItems.pageOf', { page, pages })}
      </span>
      <Button variant='outline' className='min-h-11' disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
        {t('legacyOpenItems.nextPage')}
      </Button>
    </nav>
  )
}

export function LegacyOpenItemsBody({
  data,
  isPending,
  isError,
  page,
  onPageChange,
}: {
  data: LegacyOpenItemList | undefined
  isPending: boolean
  isError: boolean
  page: number
  onPageChange: (page: number) => void
}) {
  const { t } = useTranslation('finance')
  if (isError) {
    return (
      <Alert variant='destructive'>
        <AlertDescription>{t('legacyOpenItems.loadFailed')}</AlertDescription>
      </Alert>
    )
  }
  if (isPending) {
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {t('legacyOpenItems.loading')}
      </p>
    )
  }
  const items = data?.items ?? []
  if (items.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('legacyOpenItems.empty')}</p>
  }
  return (
    <>
      <p className='text-sm font-medium' data-testid='legacy-open-items-total'>
        {t('legacyOpenItems.total', {
          amount: formatCurrency(data?.totals.remaining_amount, 'EUR'),
        })}
      </p>
      <LegacyOpenItemsTable items={items} />
      <LegacyOpenItemsCards items={items} />
      {data ? <LegacyOpenItemsPager data={data} page={page} onPageChange={onPageChange} /> : null}
    </>
  )
}
