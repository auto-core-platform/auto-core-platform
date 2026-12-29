import type { TFunction } from 'i18next'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { NO_MECHANIC_FILTER_VALUE, unpressedWorkshopOrderFilters } from '@/api/workshop-order-filters'
import { Button } from '@/components/ui/button'
import { useEstimateStateText, type EstimateState } from '@/components/workshop/EstimateStateBadge'
import type { FilterParam } from '@/hooks/useDataTableQuery'
import { formatDate } from '@/lib/format'
import { formatStatusLabel } from '@/lib/i18n/enum-labels'

const OPEN_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'].sort().join()

function statusText(t: TFunction<'workshop'>, value: string): string {
  const statuses = value.split(',')
  if ([...statuses].sort().join() === OPEN_STATUSES) return t('orders.list.quickFilters.open')
  return statuses.map((status) => formatStatusLabel(status)).join(', ')
}

function dayText(t: TFunction<'workshop'>, value: string): string {
  if (value === 'today') return t('orders.list.filterMarks.today')
  if (value === 'tomorrow') return t('orders.list.filterMarks.tomorrow')
  return formatDate(value)
}

type MechanicNames = ReadonlyMap<string, string> | null | undefined
type Describe = (
  value: string,
  t: TFunction<'workshop'>,
  estimateLabels: Record<EstimateState, string>,
  mechanicNames: MechanicNames,
) => string

/** Names where the user may read them, else a neutral word: never a raw id. */
function mechanicText(t: TFunction<'workshop'>, value: string, names: MechanicNames): string {
  return value
    .split(',')
    .map((id) => (id === NO_MECHANIC_FILTER_VALUE ? t('orders.list.noMechanic') : (names?.get(id) ?? t('orders.list.filterMarks.oneMechanic'))))
    .join(', ')
}

const status: Describe = (value, t) => t('orders.list.filterMarks.status', { value: statusText(t, value) })

const DESCRIPTIONS: Partial<Record<string, Describe>> = {
  status,
  statuses: status,
  scheduled_from: (value, t) => t('orders.list.filterMarks.scheduledFrom', { value: dayText(t, value) }),
  scheduled_before: (value, t) => t('orders.list.filterMarks.scheduledBefore', { value: dayText(t, value) }),
  include_due: (_value, t) => t('orders.list.quickFilters.today'),
  waiting_tasks: (_value, t) => t('orders.list.quickFilters.waiting'),
  pickup_ready: (_value, t) => t('orders.list.quickFilters.pickup'),
  estimate_state: (value, t, labels) =>
    t('orders.list.filterMarks.estimate', {
      value: value.split(',').map((state) => labels[state as EstimateState] ?? state).join(', '),
    }),
  mechanicId: (value, t, _labels, names) => t('orders.list.filterMarks.mechanic', { value: mechanicText(t, value, names) }),
  customer_id: (_value, t) => t('orders.list.filterMarks.customer'),
  vehicle_id: (_value, t) => t('orders.list.filterMarks.vehicle'),
}

/** Removable marks for the URL filters that no quick filter shows, so a narrowed list says why (AUT-2869). */
export function WorkshopOrderFilterMarks({
  filters,
  onRemove,
  mechanicNames,
}: {
  filters: FilterParam[]
  onRemove: (field: string) => void
  mechanicNames?: MechanicNames
}) {
  const { t } = useTranslation('workshop')
  const { shortLabels } = useEstimateStateText()
  const marks = unpressedWorkshopOrderFilters(filters)
  if (marks.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2" data-testid="workshop-order-filter-marks">
      {marks.map(({ field, value }) => {
        const label = DESCRIPTIONS[field]?.(value, t, shortLabels, mechanicNames) ?? t('orders.list.filterMarks.other', { value })
        return (
          <Button
            key={field}
            type="button"
            variant="secondary"
            size="sm"
            className="h-auto min-h-11 whitespace-normal px-2.5 text-left md:min-h-8"
            aria-label={t('orders.list.filterMarks.remove', { label })}
            data-testid={`workshop-order-filter-mark-${field}`}
            data-action-exempt="ui-state"
            onClick={() => onRemove(field)}
          >
            <span className="min-w-0 break-words">{label}</span>
            <X className="ml-1.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </Button>
        )
      })}
    </div>
  )
}
