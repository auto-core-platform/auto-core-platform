import type { WorkshopCapacityMechanicCell, WorkshopCapacityWeek } from '@/api/workshop'

export function isFullDayAbsence(cell: WorkshopCapacityMechanicCell): boolean {
  return cell.absence !== null && (cell.absenceDayPart == null || cell.absenceDayPart === 'FULL')
}

/** Away for the whole day: full-day leave or no working hours. */
export function isMechanicOff(cell: WorkshopCapacityMechanicCell): boolean {
  return isFullDayAbsence(cell) || cell.capacityHours === 0
}

/** Problems of one day that only the other grid shows row by row. Past days report nothing. */
export function dayConflicts(week: WorkshopCapacityWeek, date: string) {
  const counts = { overbookedMechanics: 0, awayMechanics: 0, overbookedBays: 0 }
  if (date < week.today) return counts
  for (const mechanic of week.mechanics) {
    const cell = mechanic.days.find((day) => day.date === date)
    if (!cell) continue
    if (isMechanicOff(cell)) {
      if (cell.orders.length > 0) counts.awayMechanics += 1
    } else if (cell.isOverbooked) {
      counts.overbookedMechanics += 1
    }
  }
  counts.overbookedBays = week.bays.filter((bay) => bay.days.some((day) => day.date === date && day.isOverbooked)).length
  return counts
}
