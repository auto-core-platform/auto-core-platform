import type { ColumnFiltersState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { parseStatusFilterValues } from '@/components/data-table/data-table-status-filter-chips'
import { cn } from '@/lib/utils'

/** Quick filters of the invoice list; "open" covers issued and finalized, the API derives OVERDUE itself. */
const QUICK_FILTERS = [
  { key: 'draft', statuses: ['DRAFT'] },
  { key: 'open', statuses: ['ISSUED', 'FINALIZED'] },
  { key: 'overdue', statuses: ['OVERDUE'] },
  { key: 'paid', statuses: ['PAID'] },
] as const

type QuickFilterKey = (typeof QUICK_FILTERS)[number]['key']

const QUICK_FILTER_STATUSES: ReadonlySet<string> = new Set(QUICK_FILTERS.flatMap((filter) => filter.statuses))

/** Statuses without a quick filter (e.g. CANCELLED from a saved view) keep their removable chip. */
export function statusesWithoutQuickFilter(statusFilter: string | undefined): string | undefined {
  const rest = parseStatusFilterValues(statusFilter).filter((status) => !QUICK_FILTER_STATUSES.has(status))
  return rest.join(',') || undefined
}

export function isQuickFilterActive(values: string[], statuses: readonly string[]) {
  return statuses.some((status) => values.includes(status))
}

/** Adds or removes the statuses of one quick filter, keeping every other status in the URL value. */
export function toggleQuickFilter(previous: ColumnFiltersState, statuses: readonly string[]): ColumnFiltersState {
  const current = parseStatusFilterValues(String(previous.find((filter) => filter.id === 'status')?.value ?? ''))
  const next = isQuickFilterActive(current, statuses)
    ? current.filter((status) => !statuses.includes(status))
    : [...current, ...statuses.filter((status) => !current.includes(status))]
  const others = previous.filter((filter) => filter.id !== 'status')
  return next.length > 0 ? [...others, { id: 'status', value: next.join(',') }] : others
}

export function InvoiceStatusQuickFilters({
  statusFilter,
  onToggle,
}: {
  statusFilter: string | undefined
  onToggle: (statuses: readonly string[]) => void
}) {
  const { t } = useTranslation('sales')
  const values = parseStatusFilterValues(statusFilter)
  const labels: Record<QuickFilterKey, string> = {
    draft: t('invoices.list.quickFilters.draft'),
    open: t('invoices.list.quickFilters.open'),
    overdue: t('invoices.list.quickFilters.overdue'),
    paid: t('invoices.list.quickFilters.paid'),
  }
  return (
    <div role="group" aria-label={t('invoices.list.quickFilters.label')} className="flex flex-wrap gap-2">
      {QUICK_FILTERS.map(({ key, statuses }) => {
        const active = isQuickFilterActive(values, statuses)
        return (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={active ? 'secondary' : 'outline'}
            aria-pressed={active}
            onClick={() => onToggle(statuses)}
            className={cn('h-11 px-3 md:h-8', active && 'ring-1 ring-primary')}
            data-testid={`invoice-quick-filter-${key}`}
          >
            {labels[key]}
          </Button>
        )
      })}
    </div>
  )
}
