import { useTranslation } from 'react-i18next'

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TENANT_STATUS_FILTERS, type TenantStatusFilter as Status, parseTenantStatusFilter } from './useTenantList'

type Counts = { all: number; active: number; inactive: number }

/** Alle / Aktiv / Inaktiv above the tenant list, with the number of matches per status. */
export function TenantStatusFilter({
  value,
  counts,
  onChange,
}: {
  value: Status
  counts: Counts | undefined
  onChange: (next: Status) => void
}) {
  const { t } = useTranslation('platform')
  return (
    <ToggleGroup
      type='single'
      variant='outline'
      value={value}
      // Radix reports '' when the pressed item is pressed again: the filter keeps its value.
      onValueChange={(next) => onChange(parseTenantStatusFilter(next || value))}
      aria-label={t('tenants.statusFilter.label')}
      className='flex-wrap'
    >
      {TENANT_STATUS_FILTERS.map((status) => (
        <ToggleGroupItem key={status} value={status} className='min-h-11 min-w-11' data-testid={`tenant-status-filter-${status}`}>
          {t(`tenants.statusFilter.${status}`)}
          {counts ? <span className='text-xs text-muted-foreground'> ({counts[status]})</span> : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
