import type { ColumnFiltersState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { DataTableStatusQuickFilters, StatusQuickFilterToggle, type StatusQuickFilterOption } from '@/components/data-table/data-table-status-quick-filters'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import {
  ALL_STATUSES,
  OPEN_TRANSFER_STATUSES,
  SINGLE_TRANSFER_STATUSES,
  effectiveTransferStatuses,
  showAllTransferStatuses,
  toggleTodoFilter,
  toggleTransferStatuses,
} from './stock-transfer-list-filters'

type FilterChange = (updater: (previous: ColumnFiltersState) => ColumnFiltersState) => void

/** Todo view (own step at the active site, with count) plus the multi-select status filter; default is open. */
export function StockTransferListFilters({
  statusFilter,
  todoActive,
  todoCount,
  hasActiveSite,
  onChange,
}: {
  statusFilter: string | undefined
  todoActive: boolean
  todoCount: number
  hasActiveSite: boolean
  onChange: FilterChange
}) {
  const { t } = useTranslation('inventory')
  const shown = effectiveTransferStatuses(statusFilter)
  const options: StatusQuickFilterOption[] = [
    { key: 'open', label: t('stockTransfers.list.quickFilters.open'), statuses: OPEN_TRANSFER_STATUSES },
    ...SINGLE_TRANSFER_STATUSES.map((status) => ({ key: status, label: formatStatusLabel(status), statuses: [status] })),
  ]
  return (
    <div className="flex max-w-full min-w-0 flex-nowrap gap-2 overflow-x-auto md:flex-wrap md:overflow-visible [&_[role=group]]:flex-nowrap [&_[role=group]]:shrink-0 md:[&_[role=group]]:flex-wrap [&_button]:shrink-0 [&_button]:whitespace-nowrap" data-testid="stock-transfer-filter-chips">
      <StatusQuickFilterToggle
        pressed={todoActive}
        testId="stock-transfer-quick-filter-todo"
        onClick={() => onChange(toggleTodoFilter)}
      >
        {t('stockTransfers.list.quickFilters.todo', { count: hasActiveSite ? todoCount : 0 })}
      </StatusQuickFilterToggle>
      <DataTableStatusQuickFilters
        statusFilter={shown?.join(',') ?? ALL_STATUSES}
        options={options}
        groupLabel={t('stockTransfers.list.quickFilters.label')}
        testIdPrefix="stock-transfer-quick-filter"
        onToggle={(statuses) => onChange((previous) => toggleTransferStatuses(previous, statuses))}
      />
      <StatusQuickFilterToggle pressed={shown === null} testId="stock-transfer-quick-filter-all" onClick={() => onChange(showAllTransferStatuses)}>
        {t('stockTransfers.list.quickFilters.all')}
      </StatusQuickFilterToggle>
    </div>
  )
}
