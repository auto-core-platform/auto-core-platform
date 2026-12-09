import type { ColumnFiltersState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { DataTableStatusQuickFilters, type StatusQuickFilterOption } from '@/components/data-table/data-table-status-quick-filters'
import { Button } from '@/components/ui/button'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'
import { cn } from '@/lib/utils'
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

function ToggleButton({ pressed, testId, onClick, children }: { pressed: boolean; testId: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? 'secondary' : 'outline'}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn('h-11 px-3 md:h-8', pressed && 'ring-1 ring-primary')}
      data-testid={testId}
    >
      {children}
    </Button>
  )
}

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
    <div className="flex flex-wrap gap-2">
      <ToggleButton
        pressed={todoActive}
        testId="stock-transfer-quick-filter-todo"
        onClick={() => onChange(toggleTodoFilter)}
      >
        {t('stockTransfers.list.quickFilters.todo', { count: hasActiveSite ? todoCount : 0 })}
      </ToggleButton>
      <DataTableStatusQuickFilters
        statusFilter={shown?.join(',') ?? ALL_STATUSES}
        options={options}
        groupLabel={t('stockTransfers.list.quickFilters.label')}
        testIdPrefix="stock-transfer-quick-filter"
        onToggle={(statuses) => onChange((previous) => toggleTransferStatuses(previous, statuses))}
      />
      <ToggleButton pressed={shown === null} testId="stock-transfer-quick-filter-all" onClick={() => onChange(showAllTransferStatuses)}>
        {t('stockTransfers.list.quickFilters.all')}
      </ToggleButton>
    </div>
  )
}
