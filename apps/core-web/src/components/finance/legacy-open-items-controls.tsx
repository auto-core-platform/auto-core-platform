import type { Access } from '@/access/access'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { fetchLegacyOpenItemsCsv, type LegacyOpenItemFilter } from '@/api/useLegacyOpenItems'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createLegacyOpenItemsExportAction } from '@/features/actions/legacy-open-item-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LegacyOpenItemsCards, LegacyOpenItemsTable } from '@/components/finance/legacy-open-items-parts'
import type { LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { triggerBlobDownload } from '@/lib/download'
import { formatCurrency } from '@/lib/utils'

export const ALL_CUSTOMERS = 'all'

const SAFE_ID = /^[\w-]{1,64}$/

function readPage(raw: string | null) {
  const page = Number(raw)
  return Number.isInteger(page) && page > 1 ? page : 1
}

/** Filter, overdue switch and page live in the URL (`?customerId=…&overdue=true&page=2`), so reload, back and shared links keep them. */
export function useLegacyOpenItemFilter() {
  const [searchParams, setSearchParams] = useSearchParams()
  const rawCustomer = searchParams.get('customerId')
  const customerId = rawCustomer && SAFE_ID.test(rawCustomer) ? rawCustomer : ALL_CUSTOMERS
  const overdueOnly = searchParams.get('overdue') === 'true'
  const page = readPage(searchParams.get('page'))
  const update = (changes: Record<string, string | null>, options?: { replace?: boolean }) => {
    const next = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    setSearchParams(next, options)
  }
  const filter: LegacyOpenItemFilter = {
    overdue: overdueOnly,
    customerId: customerId === ALL_CUSTOMERS ? undefined : customerId,
  }
  return {
    filter,
    page,
    setPage: (value: number) => update({ page: value > 1 ? String(value) : null }),
    overdueOnly,
    setOverdueOnly: (toggle: (value: boolean) => boolean) =>
      update({ overdue: toggle(overdueOnly) ? 'true' : null, page: null }),
    customerId,
    setCustomerId: (value: string) =>
      update({ customerId: value === ALL_CUSTOMERS ? null : value, page: null }),
  }
}

/** Unknown (foreign or stale) customer ids fall back to "all customers" once the options are loaded. */
export function useDropUnknownCustomer(customerId: string, customers: LegacyOpenItemList['customers'] | undefined) {
  const [, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (!customers || customers.length === 0 || customerId === ALL_CUSTOMERS) return
    if (customers.some((customer) => customer.customer_id === customerId)) return
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.delete('customerId')
        next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [customers, customerId, setSearchParams])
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
      <Select value={state.customerId} onValueChange={state.setCustomerId}>
        <SelectTrigger className='min-h-11 w-full sm:w-64' aria-label={t('legacyOpenItems.customerFilter')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_CUSTOMERS}>{t('legacyOpenItems.allCustomers')}</SelectItem>
          {customers.map((customer) => (
            <SelectItem key={customer.customer_id} value={customer.customer_id}>
              {customer.customer_name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
