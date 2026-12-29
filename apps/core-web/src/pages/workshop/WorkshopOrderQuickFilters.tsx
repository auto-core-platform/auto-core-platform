import type { ReactNode } from 'react'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { TFunction } from 'i18next'

import {
  DEFAULT_WORKSHOP_ORDER_QUICK_FILTER,
  activeWorkshopOrderQuickFilter,
  WORKSHOP_ORDER_STATUS_SCOPE_FIELDS,
  WORKSHOP_ORDER_QUICK_FILTERS,
  type WorkshopOrderQuickFilter,
} from '@/api/workshop-order-filters'
import type { CappedListCount } from '@/api/cursor-list'
import { useWorkshopOrderAllViewCount } from '@/api/workshop-order-list'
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

/** One quick filter at a time; the default "open" leaves the URL clean, every other choice is `filter_status`. */
export function WorkshopOrderQuickFilters({
  active,
  onSelect,
  t,
}: {
  active: WorkshopOrderQuickFilter | undefined
  onSelect: (key: WorkshopOrderQuickFilter) => void
  t: TFunction<'workshop'>
}) {
  return (
    <div role='group' aria-label={t('orders.list.quickFilters.label')} className='flex flex-wrap gap-2'>
      {WORKSHOP_ORDER_QUICK_FILTERS.map((key) => (
        <StatusQuickFilterToggle
          key={key}
          pressed={key === active}
          testId={`workshop-order-quick-filter-${key}`}
          onClick={() => onSelect(key)}
        >
          {quickFilterLabel(t, key)}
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
  { count, isCapped }: CappedListCount,
  showAll: () => void,
): DataTableEmptyState {
  const values = { count, formatted: isCapped ? `${formatNumber(count)}+` : formatNumber(count) }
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
  list: Parameters<typeof useWorkshopOrderAllViewCount>[2],
) {
  const active = activeWorkshopOrderQuickFilter(queryParams.filters)
  const allViewCount = useWorkshopOrderAllViewCount(queryParams, active, list)
  const select = (key: WorkshopOrderQuickFilter) =>
    setColumnFilters((previous) => {
      const others = previous.filter((filter) => filter.id !== 'status' && !WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.id))
      return key === DEFAULT_WORKSHOP_ORDER_QUICK_FILTER ? others : [...others, { id: 'status', value: key }]
    })
  const remove = (field: string) => setColumnFilters((previous) => previous.filter((filter) => filter.id !== field))
  /** No empty state while the list failed: the table shows its error instead. */
  const emptyState = (isError: boolean, createAction: ReactNode) => {
    if (isError) return undefined
    if (active === 'all') return { message: t('orders.list.empty'), action: createAction }
    if (allViewCount?.count) return elsewhereEmptyState(t, active, allViewCount, () => select('all'))
    return { message: t('orders.list.emptyFiltered') }
  }
  return { active, select, remove, emptyState }
}
