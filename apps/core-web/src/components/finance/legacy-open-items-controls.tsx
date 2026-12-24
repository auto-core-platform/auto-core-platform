import type { Access } from '@/access/access'
import { ChevronsLeft, ChevronsRight } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  fetchLegacyOpenItemsCsv,
  type LegacyOpenItemCustomerOptions,
  type LegacyOpenItemCustomerTotals,
  type LegacyOpenItemFilter,
  type LegacyOpenItemList,
} from '@/api/useLegacyOpenItems'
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
import {
  LegacyOpenItemsCards,
  LegacyOpenItemsSkeleton,
  LegacyOpenItemsTable,
} from '@/components/finance/legacy-open-items-parts'
import { LegacyOpenItemCustomersList } from '@/components/finance/legacy-open-items-customers'
import { LegacyOpenItemSortSelect, type LegacyOpenItemSortProps } from './legacy-open-items-sort'
import {
  parseLegacyOpenItemBucket,
  parseLegacyOpenItemSort,
  type LegacyOpenItemAgeBucket,
  type LegacyOpenItemSort,
} from '@/lib/legacy-open-items-view'
import { triggerBlobDownload } from '@/lib/download'
import { formatCurrency } from '@/lib/utils'
import { LegacyOpenItemsNoImport } from './legacy-open-items-no-import'

const SEARCH_DEBOUNCE_MS = 300

type PageInfo = { total: number; page_size: number }

// The API validates customerId as UUID and answers 400 otherwise, so anything else counts as "all customers".
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readPage(raw: string | null) {
  const page = Number(raw)
  return Number.isInteger(page) && page > 1 ? page : 1
}

export type LegacyOpenItemsView = 'items' | 'customers'

/** The search box and its debounced, URL-synced value (`?search=`); a new value returns to page 1. */
function useLegacyOpenItemSearch() {
  const [searchParams, setSearchParams] = useSearchParams()
  // A Cmd+K hit opens the list with `?search=<doc no>`; the box shows it and the list is filtered at once.
  const urlSearch = (searchParams.get('search') ?? '').trim()
  const [searchInput, setSearchInput] = useState(urlSearch)
  const [search, setSearch] = useState(urlSearch)
  const [seenUrlSearch, setSeenUrlSearch] = useState(urlSearch)
  if (urlSearch !== seenUrlSearch) {
    setSeenUrlSearch(urlSearch)
    if (urlSearch && urlSearch !== search) {
      setSearchInput(urlSearch)
      setSearch(urlSearch)
    }
  }
  useEffect(() => {
    if (searchInput.trim() === search) return
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim()
      setSearch(trimmed)
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          next.delete('page')
          if (trimmed) next.set('search', trimmed)
          else next.delete('search')
          return next
        },
        { replace: true },
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput, search, setSearchParams])
  return { search, searchInput, setSearchInput }
}

/** Filter, overdue switch and page live in the URL (`?customerId=…&overdue=true&page=2`), so reload, back and shared links keep them. */
export function useLegacyOpenItemFilter() {
  const [searchParams, setSearchParams] = useSearchParams()
  const rawCustomer = searchParams.get('customerId')
  const customerId = rawCustomer && UUID_PATTERN.test(rawCustomer) ? rawCustomer : ALL_CUSTOMERS
  const overdueOnly = searchParams.get('overdue') === 'true'
  const includeSettled = searchParams.get('settled') === 'true'
  const page = readPage(searchParams.get('page'))
  const sort = parseLegacyOpenItemSort(searchParams)
  const bucket = parseLegacyOpenItemBucket(searchParams)
  const view: LegacyOpenItemsView = searchParams.get('tab') === 'customers' ? 'customers' : 'items'
  const update = (changes: Record<string, string | null>, options?: { replace?: boolean }) => {
    const next = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    setSearchParams(next, options)
  }
  const { search, searchInput, setSearchInput } = useLegacyOpenItemSearch()
  const filter: LegacyOpenItemFilter = {
    overdue: overdueOnly,
    includeSettled: includeSettled || undefined,
    customerId: customerId === ALL_CUSTOMERS ? undefined : customerId,
    search: search || undefined,
    bucket,
    sort: sort?.field,
    direction: sort?.direction,
  }
  return {
    sort,
    setSort: (value: LegacyOpenItemSort | undefined) =>
      update({ sort: value?.field ?? null, dir: value?.direction ?? null, page: null }),
    bucket,
    setBucket: (value: LegacyOpenItemAgeBucket | undefined) => update({ bucket: value ?? null, page: null }),
    filter,
    page,
    view,
    setView: (next: LegacyOpenItemsView) => update({ tab: next === 'customers' ? next : null, page: null }),
    setPage: (value: number) => update({ page: value > 1 ? String(value) : null }),
    overdueOnly,
    setOverdueOnly: (toggle: (value: boolean) => boolean) =>
      update({ overdue: toggle(overdueOnly) ? 'true' : null, page: null }),
    includeSettled,
    setIncludeSettled: () => update({ settled: includeSettled ? null : 'true', page: null }),
    searchInput,
    setSearchInput,
    customerId,
    setCustomerId: (value: string) =>
      update({ customerId: value === ALL_CUSTOMERS ? null : value, page: null }),
  }
}

/** A malformed or unknown (foreign, stale) customer id is dropped from the URL, falling back to "all customers". */
export function useDropUnknownCustomer(customerId: string, options: LegacyOpenItemCustomerOptions | undefined) {
  const [searchParams, setSearchParams] = useSearchParams()
  const hasRawCustomer = searchParams.has('customerId')
  const malformed = hasRawCustomer && customerId === ALL_CUSTOMERS
  const unknown = customerId !== ALL_CUSTOMERS && options?.options.length === 0
  useEffect(() => {
    if (!malformed && !unknown) return
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.delete('customerId')
        next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [malformed, unknown, setSearchParams])
}

/** A stale link to a page beyond the end (the snapshot shrank) steps back to the last page. */
export function useClampPage(page: number, data: PageInfo | undefined) {
  const [, setSearchParams] = useSearchParams()
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  const outOfRange = Boolean(data) && page > lastPage
  useEffect(() => {
    if (!outOfRange) return
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (lastPage > 1) next.set('page', String(lastPage))
        else next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [outOfRange, lastPage, setSearchParams])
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
  selectedName,
}: {
  state: FilterState
  selectedName: string | undefined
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
      <Button
        variant={state.includeSettled ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={state.includeSettled}
        onClick={state.setIncludeSettled}
      >
        {t('legacyOpenItems.showSettled')}
      </Button>
      <LegacyOpenItemSearchInput value={state.searchInput} onChange={state.setSearchInput} />
      <LegacyOpenItemCustomerCombobox value={state.customerId} selectedName={selectedName} onChange={state.setCustomerId} />
      {state.view === 'items' ? <LegacyOpenItemSortSelect sort={state.sort} onSortChange={state.setSort} /> : null}
    </div>
  )
}

function LegacyOpenItemsPager({
  data,
  page,
  onPageChange,
}: {
  data: PageInfo
  page: number
  onPageChange: (page: number) => void
}) {
  const { t } = useTranslation('finance')
  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  if (pages === 1) return null
  const jump = (target: number, label: string, Icon: typeof ChevronsLeft) => (
    <Button
      variant='outline'
      className='min-h-11 w-11 shrink-0 px-0'
      aria-label={label}
      disabled={target === page}
      onClick={() => onPageChange(target)}
    >
      <Icon aria-hidden='true' className='size-4' />
    </Button>
  )
  return (
    <nav className='flex flex-wrap items-center justify-between gap-2' aria-label={t('legacyOpenItems.pageOf', { page, pages })}>
      <span className='order-first w-full text-center text-sm text-muted-foreground sm:order-none sm:w-auto' data-testid='legacy-open-items-page'>
        {t('legacyOpenItems.pageOf', { page, pages })}
      </span>
      <div className='flex w-full items-center justify-center gap-1 sm:w-auto sm:gap-2'>
        {jump(1, t('legacyOpenItems.firstPage'), ChevronsLeft)}
        <Button variant='outline' className='min-h-11 flex-1 px-2 sm:flex-none sm:px-4' disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          {t('legacyOpenItems.previousPage')}
        </Button>
        <Button variant='outline' className='min-h-11 flex-1 px-2 sm:flex-none sm:px-4' disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
          {t('legacyOpenItems.nextPage')}
        </Button>
        {jump(pages, t('legacyOpenItems.lastPage'), ChevronsRight)}
      </div>
    </nav>
  )
}

/** Open and overdue sum of the current filter, over all pages. */
function LegacyOpenItemsTotals({ totals }: { totals: LegacyOpenItemList['totals'] }) {
  const { t } = useTranslation('finance')
  return (
    <p className='flex flex-wrap gap-x-2 text-sm font-medium'>
      <span data-testid='legacy-open-items-total'>
        {t('legacyOpenItems.total', { amount: formatCurrency(totals.remaining_amount, 'EUR') })}
      </span>
      <span aria-hidden='true'>·</span>
      <span data-testid='legacy-open-items-overdue-total'>
        {t('legacyOpenItems.overdueTotal', { amount: formatCurrency(totals.overdue_amount, 'EUR') })}
      </span>
    </p>
  )
}

type ListStateProps = {
  data: (PageInfo & Pick<LegacyOpenItemList, 'as_of' | 'closed' | 'totals'>) | undefined
  isPending: boolean
  isError: boolean
  isRetrying: boolean
  onRetry: () => void
  page: number
  onPageChange: (page: number) => void
}

/** Error, loading and empty states, the signed total and the pager shared by both views. */
function LegacyOpenItemsState({
  data,
  isPending,
  isError,
  isRetrying,
  onRetry,
  page,
  onPageChange,
  isEmpty,
  children,
}: ListStateProps & { isEmpty: boolean; children: ReactNode }) {
  const { t } = useTranslation(['finance', 'common'])
  if (isError) {
    return (
      <Alert variant='destructive' className='flex flex-wrap items-center justify-between gap-2'>
        <AlertDescription>{t('legacyOpenItems.loadFailed')}</AlertDescription>
        <Button variant='outline' className='min-h-11' disabled={isRetrying} onClick={onRetry}>
          {t('common:actions.retry')}
        </Button>
      </Alert>
    )
  }
  if (isPending) return <LegacyOpenItemsSkeleton />
  if (data?.as_of === null && !data.closed && isEmpty) return <LegacyOpenItemsNoImport />
  if (!data || isEmpty) {
    return <p className='text-sm text-muted-foreground'>{t('legacyOpenItems.empty')}</p>
  }
  return (
    <>
      <LegacyOpenItemsTotals totals={data.totals} />
      {children}
      <LegacyOpenItemsPager data={data} page={page} onPageChange={onPageChange} />
    </>
  )
}

export function LegacyOpenItemsBody({
  sort,
  onSortChange,
  ...props
}: LegacyOpenItemSortProps & Omit<ListStateProps, 'data'> & { data: LegacyOpenItemList | undefined }) {
  const items = props.data?.items ?? []
  return (
    <LegacyOpenItemsState {...props} isEmpty={items.length === 0}>
      <LegacyOpenItemsTable items={items} sort={sort} onSortChange={onSortChange} />
      <LegacyOpenItemsCards items={items} />
    </LegacyOpenItemsState>
  )
}

export function LegacyOpenItemCustomersBody(
  props: Omit<ListStateProps, 'data'> & { data: LegacyOpenItemCustomerTotals | undefined },
) {
  const customers = props.data?.items ?? []
  return (
    <LegacyOpenItemsState {...props} isEmpty={customers.length === 0}>
      <LegacyOpenItemCustomersList customers={customers} />
    </LegacyOpenItemsState>
  )
}
