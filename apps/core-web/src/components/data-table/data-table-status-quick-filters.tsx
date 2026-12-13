import type { ColumnFiltersState } from '@tanstack/react-table'

import { Button } from '@/components/ui/button'
import { parseStatusFilterValues } from '@/components/data-table/data-table-status-filter-chips'
import { cn } from '@/lib/utils'

export type StatusQuickFilterOption = { key: string; label: string; statuses: readonly string[] }

/** Statuses without a quick filter (e.g. CANCELLED from a saved view) keep their removable chip. */
export function statusesWithoutQuickFilter(
  statusFilter: string | undefined,
  options: readonly StatusQuickFilterOption[],
): string | undefined {
  const covered = new Set(options.flatMap((option) => option.statuses))
  const rest = parseStatusFilterValues(statusFilter).filter((status) => !covered.has(status))
  return rest.join(',') || undefined
}

function isQuickFilterActive(values: string[], statuses: readonly string[]) {
  return statuses.every((status) => values.some((value) => value.toUpperCase() === status))
}

/** Adds or removes the statuses of one quick filter, keeping every other status in the URL value. */
export function toggleQuickFilter(previous: ColumnFiltersState, statuses: readonly string[]): ColumnFiltersState {
  const current = parseStatusFilterValues(String(previous.find((filter) => filter.id === 'status')?.value ?? ''))
  const next = isQuickFilterActive(current, statuses)
    ? current.filter((status) => !statuses.includes(status.toUpperCase()))
    : [...current, ...statuses.filter((status) => !current.some((value) => value.toUpperCase() === status))]
  const others = previous.filter((filter) => filter.id !== 'status')
  return next.length > 0 ? [...others, { id: 'status', value: next.join(',') }] : others
}

export function StatusQuickFilterToggle({
  pressed,
  testId,
  onClick,
  children,
}: {
  pressed: boolean
  testId: string
  onClick: () => void
  children: React.ReactNode
}) {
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

export function DataTableStatusQuickFilters({
  statusFilter,
  options,
  groupLabel,
  testIdPrefix,
  onToggle,
}: {
  statusFilter: string | undefined
  options: readonly StatusQuickFilterOption[]
  groupLabel: string
  testIdPrefix: string
  onToggle: (statuses: readonly string[]) => void
}) {
  const values = parseStatusFilterValues(statusFilter)
  return (
    <div role="group" aria-label={groupLabel} className="flex flex-wrap gap-2">
      {options.map(({ key, label, statuses }) => {
        const active = isQuickFilterActive(values, statuses)
        return (
          <StatusQuickFilterToggle
            key={key}
            pressed={active}
            testId={`${testIdPrefix}-${key}`}
            onClick={() => onToggle(statuses)}
          >
            {label}
          </StatusQuickFilterToggle>
        )
      })}
    </div>
  )
}
