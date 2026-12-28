import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { dayConflicts } from '@/features/workshop/capacity/capacity-conflicts'
import { capacityViewParams, type CapacityView } from '@/features/workshop/capacity/capacity-view-params'

type CapacityDayConflictsProps = {
  week: WorkshopCapacityWeek
  date: string
  /** The grid on screen; the hints lead to the other one. */
  view: CapacityView
}

/** Day header hints: "1 Mechaniker überbucht" on the bay grid, "1 Arbeitsplatz überbucht" on the mechanic grid. */
export function CapacityDayConflicts({ week, date, view }: CapacityDayConflictsProps) {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const counts = dayConflicts(week, date)
  const hints =
    view === 'bay'
      ? [
          counts.overbookedMechanics > 0 && t('capacity.conflicts.mechanicsOverbooked', { count: counts.overbookedMechanics }),
          counts.awayMechanics > 0 && t('capacity.conflicts.mechanicsAway', { count: counts.awayMechanics }),
        ]
      : [counts.overbookedBays > 0 && t('capacity.conflicts.baysOverbooked', { count: counts.overbookedBays })]
  const shown = hints.filter((hint) => hint !== false)
  if (shown.length === 0) return null
  const search = capacityViewParams(searchParams, view === 'bay' ? 'mechanic' : 'bay', date).toString()

  return (
    <span className="mt-1 flex flex-col items-start" data-testid="capacity-day-conflicts">
      {shown.map((hint) => (
        <Link
          key={hint}
          to={{ search }}
          replace
          className="inline-flex min-h-11 items-center rounded-sm text-xs font-semibold text-destructive underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {hint}
        </Link>
      ))}
    </span>
  )
}
