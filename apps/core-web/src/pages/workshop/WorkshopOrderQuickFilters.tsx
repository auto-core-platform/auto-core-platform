import { useEffect, useRef, type ReactNode } from 'react'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { TFunction } from 'i18next'

import {
  DEFAULT_WORKSHOP_ORDER_QUICK_FILTER,
  activeWorkshopOrderQuickFilter,
  isOnlyMyOrdersFilter,
  WORKSHOP_ORDER_STATUS_SCOPE_FIELDS,
  WORKSHOP_ORDER_QUICK_FILTERS,
  type WorkshopOrderQuickFilter,
} from '@/api/workshop-order-filters'
import type { CappedListCount } from '@/api/cursor-list'
import { useWorkshopOrderViewCounts, type WorkshopOrderViewCounts } from '@/api/workshop-order-list'
import { StatusQuickFilterToggle } from '@/components/data-table/data-table-status-quick-filters'
import type { DataTableEmptyState } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'
import { formatNumber } from '@/lib/format'

function quickFilterLabel(t: TFunction<'workshop'>, key: WorkshopOrderQuickFilter): string {
  switch (key) {
    case 'open':
      return t('orders.list.quickFilters.open')
    case 'today':
      return t('orders.list.quickFilters.today')
    case 'waiting':
      return t('orders.list.quickFilters.waiting')
    case 'pickup':
      return t('orders.list.quickFilters.pickup')
    case 'ready':
      return t('orders.list.quickFilters.ready')
    case 'cancelled':
      return t('orders.list.quickFilters.cancelled')
    case 'all':
      return t('orders.list.quickFilters.all')
  }
}

function formatCount({ count, isCapped }: CappedListCount): string {
  return isCapped ? `${formatNumber(count)}+` : formatNumber(count)
}

function ViewCount({ count }: { count: CappedListCount | undefined }) {
  if (!count) return null
  return (
    <>
      {' '}
      <span className='ml-1 tabular-nums text-muted-foreground'>{formatCount(count)}</span>
    </>
  )
}

/**
 * Brings the pressed view into the sideways-scrolling row of the phone, on load and on change (AUT-4033). Once the
 * counts are there it leaves the row alone: a filter reloads them, and scrolling then would move its open list away.
 */
function usePressedViewInSight(active: WorkshopOrderQuickFilter | undefined, counts: WorkshopOrderViewCounts) {
  const groupRef = useRef<HTMLDivElement>(null)
  // Counts widen the tabs when they arrive, so the position is checked again.
  const shownCounts = WORKSHOP_ORDER_QUICK_FILTERS.map((key) => counts[key]?.count).join()
  const allCounted = WORKSHOP_ORDER_QUICK_FILTERS.every((key) => counts[key])
  const placed = useRef<WorkshopOrderQuickFilter>(undefined)
  useEffect(() => {
    if (active && placed.current === active) return
    const pressed = groupRef.current?.querySelector('[aria-pressed="true"]')
    const row = groupRef.current?.closest('[data-toolbar-scroll]')
    if (!pressed || !row) return
    const tab = pressed.getBoundingClientRect()
    const view = row.getBoundingClientRect()
    // From 768 px on the row has no box of its own and nothing scrolls.
    if (view.width === 0) return
    if (allCounted) placed.current = active
    row.scrollLeft += tab.left < view.left ? tab.left - view.left : Math.max(0, tab.right - view.right)
  }, [active, shownCounts, allCounted])
  return groupRef
}

/** One quick filter at a time; the default "open" leaves the URL clean, every other choice is `filter_status`. */
export function WorkshopOrderQuickFilters({
  active,
  counts,
  onSelect,
  t,
}: {
  active: WorkshopOrderQuickFilter | undefined
  counts: WorkshopOrderViewCounts
  onSelect: (key: WorkshopOrderQuickFilter) => void
  t: TFunction<'workshop'>
}) {
  const groupRef = usePressedViewInSight(active, counts)
  return (
    <div ref={groupRef} role='group' aria-label={t('orders.list.quickFilters.label')} className='flex flex-wrap gap-1 max-md:flex-nowrap'>
      {WORKSHOP_ORDER_QUICK_FILTERS.map((key) => (
        <StatusQuickFilterToggle
          key={key}
          pressed={key === active}
          testId={`workshop-order-quick-filter-${key}`}
          onClick={() => onSelect(key)}
        >
          {quickFilterLabel(t, key)}
          <ViewCount count={counts[key]} />
        </StatusQuickFilterToggle>
      ))}
    </div>
  )
}

type SetColumnFilters = (updater: (previous: ColumnFiltersState) => ColumnFiltersState) => void

/** AUT-4021: an empty view names the matches of "all" and shows them with one click; the search term stays. */
function elsewhereEmptyState(
  t: TFunction<'workshop'>,
  active: WorkshopOrderQuickFilter | undefined,
  all: CappedListCount,
  showAll: () => void,
): DataTableEmptyState {
  const values = { count: all.count, formatted: formatCount(all) }
  return {
    message: active === 'open' ? t('orders.list.emptyOpenElsewhere', values) : t('orders.list.emptyViewElsewhere', values),
    action: (
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={showAll}>
        {t('orders.list.showAll')}
      </Button>
    ),
    whenFiltered: true,
  }
}

/** The active quick filter of the URL, how to change it, and the empty state that matches the view. */
export function useWorkshopOrderQuickFilter(
  queryParams: DataTableQueryParams,
  setColumnFilters: SetColumnFilters,
  t: TFunction<'workshop'>,
  list: { orders: unknown[] | undefined; tableProps: { isFetching: boolean } },
) {
  const active = activeWorkshopOrderQuickFilter(queryParams.filters)
  const counts = useWorkshopOrderViewCounts(queryParams)
  const isEmptyView = list.orders?.length === 0 && !list.tableProps.isFetching
  const select = (key: WorkshopOrderQuickFilter) =>
    setColumnFilters((previous) => {
      const others = previous.filter((filter) => filter.id !== 'status' && !WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.id))
      return key === DEFAULT_WORKSHOP_ORDER_QUICK_FILTER ? others : [...others, { id: 'status', value: key }]
    })
  const remove = (field: string) => setColumnFilters((previous) => previous.filter((filter) => filter.id !== field))
  /** No empty state while the list failed: the table shows its error instead. */
  const emptyState = (isError: boolean, createAction: ReactNode) => {
    if (isError) return undefined
    const all = isEmptyView ? counts.all : undefined
    // AUT-4906: nothing of this user anywhere, perhaps because the user has no linked employee.
    if (isOnlyMyOrdersFilter(queryParams) && (active === 'all' || all?.count === 0)) {
      return { message: t('serviceAdvisor.emptyMine'), whenFiltered: true }
    }
    if (active === 'all') return { message: t('orders.list.empty'), action: createAction }
    if (all?.count) return elsewhereEmptyState(t, active, all, () => select('all'))
    return { message: t('orders.list.emptyFiltered') }
  }
  return { active, counts, select, remove, emptyState }
}
