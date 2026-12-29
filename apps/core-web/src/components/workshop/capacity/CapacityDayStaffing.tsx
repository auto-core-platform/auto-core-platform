import { useTranslation } from 'react-i18next'
import type { WorkshopCapacityWeek } from '@/api/workshop'
import { formatHours } from '@/features/workshop/capacity/capacity-format'
import { CapacityPendingLeave } from './CapacityPendingLeave'

type CapacityDay = WorkshopCapacityWeek['days'][number]

/** Mechanics at work and the hours they offer; absent names in the tooltip. Nothing for closed days. */
export function CapacityDayStaffing({ day, showAbsent = false }: { day: CapacityDay; showAbsent?: boolean }) {
  const { t } = useTranslation('workshop')
  const { mechanicCount, presentMechanicCount } = day
  if (day.isClosed || mechanicCount === null || presentMechanicCount === null) return null

  const awayNames =
    day.absentMechanics && day.absentMechanics.length > 0
      ? day.absentMechanics.map((m) =>
          m.dayPart === 'MORNING' || m.dayPart === 'AFTERNOON' ? `${m.name} (${t(`dayPart.${m.dayPart}`)})` : m.name,
        )
      : day.absentMechanicNames
  const away = awayNames.length > 0 ? t('capacity.weekGrid.staffingAway', { names: awayNames.join(', ') }) : undefined
  const counts = { present: presentMechanicCount, count: mechanicCount }
  let label = t('capacity.weekGrid.staffingMany', counts)
  if (presentMechanicCount === 0) label = t('capacity.weekGrid.staffingNone')
  else if (mechanicCount === 1) label = t('capacity.weekGrid.staffingOne', counts)
  return (
    <>
      <span className="block text-xs font-normal text-muted-foreground" data-testid="capacity-day-staffing" title={away}>
        {label} · {t('capacity.weekGrid.staffingHours', { hours: formatHours(day.availableHours) })}
        {showAbsent && away ? <span className="block">{away}</span> : null}
      </span>
      <CapacityPendingLeave day={day} />
    </>
  )
}
