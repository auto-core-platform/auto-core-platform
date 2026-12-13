import type { ColumnFiltersState } from '@tanstack/react-table'
import { X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useStatusLabel } from '@/lib/i18n/enum-labels'

export function parseStatusFilterValues(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
}

export function getSingleStatusFilter(filters: { field: string; value: string }[]): string | undefined {
  const raw = filters.find((filter) => filter.field === 'status')?.value
  const values = parseStatusFilterValues(raw)
  return values.length === 1 ? values[0] : undefined
}

export function removeStatusFromColumnFilters(previous: ColumnFiltersState, statusToRemove: string): ColumnFiltersState {
  return previous.flatMap((filter) => {
    if (filter.id !== 'status') return [filter]
    const remaining = parseStatusFilterValues(String(filter.value)).filter((value) => value.toUpperCase() !== statusToRemove.toUpperCase())
    return remaining.length > 0 ? [{ ...filter, value: remaining.join(',') }] : []
  })
}

function StatusFilterChip({ status, label: labelOverride, onRemove }: { status: string; label?: string; onRemove: () => void }) {
  const statusLabel = useStatusLabel(status)
  const label = labelOverride ?? statusLabel
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={onRemove}
      className="h-11 px-2.5 md:h-8"
      data-testid={`status-filter-chip-${status}`}
    >
      <span>{label}</span>
      <X className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
    </Button>
  )
}

export function DataTableStatusFilterChips({
  statusFilter,
  onRemoveStatus,
  resolveLabel,
}: {
  statusFilter: string | undefined
  onRemoveStatus: (status: string) => void
  /** Optional list-specific wording for a status value; `undefined` keeps the shared label. */
  resolveLabel?: (status: string) => string | undefined
}) {
  const values = parseStatusFilterValues(statusFilter)
  if (values.length === 0) return null
  return (
    <>
      {values.map((status) => (
        <StatusFilterChip key={status} status={status} label={resolveLabel?.(status)} onRemove={() => onRemoveStatus(status)} />
      ))}
    </>
  )
}
