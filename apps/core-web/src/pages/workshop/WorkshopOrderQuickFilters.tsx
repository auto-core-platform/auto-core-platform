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
import { StatusQuickFilterToggle } from '@/components/data-table/data-table-status-quick-filters'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

function quickFilterLabel(t: TFunction<'workshop'>, key: WorkshopOrderQuickFilter): string {
  switch (key) {
    case 'open':
      return t('orders.list.quickFilters.open')
    case 'today':
      return t('orders.list.quickFilters.today')
    case 'waiting':
      return t('orders.list.quickFilters.waiting')
    case 'ready':
      return t('orders.list.quickFilters.ready')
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

/** The active quick filter of the URL, how to change it, and the empty state that matches the view. */
export function useWorkshopOrderQuickFilter(
  queryParams: DataTableQueryParams,
  setColumnFilters: SetColumnFilters,
  t: TFunction<'workshop'>,
) {
  const active = activeWorkshopOrderQuickFilter(queryParams.filters)
  const select = (key: WorkshopOrderQuickFilter) =>
    setColumnFilters((previous) => {
      const others = previous.filter((filter) => filter.id !== 'status' && !WORKSHOP_ORDER_STATUS_SCOPE_FIELDS.includes(filter.id))
      return key === DEFAULT_WORKSHOP_ORDER_QUICK_FILTER ? others : [...others, { id: 'status', value: key }]
    })
  /** No empty state while the list failed: the table shows its error instead. */
  const emptyState = (isError: boolean, createAction: ReactNode) =>
    isError
      ? undefined
      : active === 'all'
      ? { message: t('orders.list.empty'), action: createAction }
      : { message: t('orders.list.emptyFiltered') }
  return { active, select, emptyState }
}
