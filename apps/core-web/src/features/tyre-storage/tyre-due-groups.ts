import type { TyreSet } from '@/api/tyre-storage'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

export type DueGroupKey = 'today' | 'tomorrow' | 'dayAfter' | 'later' | 'unbooked'

export type DueGroup = { key: DueGroupKey; rows: TyreSet[] }

const GROUP_ORDER: DueGroupKey[] = ['today', 'tomorrow', 'dayAfter', 'later', 'unbooked']

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function appointmentGroup(scheduledStartAt: string, now: Date): DueGroupKey {
  const today = formatLocalDateInZone(now, DEFAULT_TIME_ZONE)
  const day = formatLocalDateInZone(new Date(scheduledStartAt), DEFAULT_TIME_ZONE)
  if (day <= today) return 'today'
  if (day === addDays(today, 1)) return 'tomorrow'
  if (day === addDays(today, 2)) return 'dayAfter'
  return 'later'
}

function compareDueRows(a: TyreSet, b: TyreSet): number {
  const left = a.nextWorkshopOrder?.scheduledStartAt ?? a.plannedSwapOn ?? ''
  const right = b.nextWorkshopOrder?.scheduledStartAt ?? b.plannedSwapOn ?? ''
  return left.localeCompare(right)
}

/** Groups due sets by appointment day; unbooked sets stay a calling list sorted by planned swap date. */
export function groupDueTyreSets(rows: TyreSet[], now: Date): DueGroup[] {
  const buckets = new Map<DueGroupKey, TyreSet[]>(GROUP_ORDER.map((key) => [key, []]))
  for (const row of rows) {
    const key = row.nextWorkshopOrder
      ? appointmentGroup(row.nextWorkshopOrder.scheduledStartAt, now)
      : 'unbooked'
    buckets.get(key)?.push(row)
  }
  return GROUP_ORDER.map((key) => ({ key, rows: [...(buckets.get(key) ?? [])].sort(compareDueRows) })).filter(
    (group) => group.rows.length > 0,
  )
}

/** Urgency to flag on a due row; good and unmeasured sets get none. */
export function dueUrgency(row: TyreSet): 'URGENT' | 'RECOMMENDED' | null {
  const status = row.latestMeasurement?.worstStatus
  return status === 'URGENT' || status === 'RECOMMENDED' ? status : null
}
