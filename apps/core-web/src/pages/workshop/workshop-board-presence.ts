import type { TFunction } from 'i18next'
import type { WorkshopResourcesResponse } from '@/api/workshop'
import { formatIsoDateOnly, formatTimeInZone, resolvedSystemTimeZone } from '@/lib/format'

type Mechanic = WorkshopResourcesResponse['mechanics'][number]

/** Today's presence of a mechanic as the resources endpoint reports it (AUT-1868). */
export type BoardPresence = Pick<Mechanic, 'presenceStatus' | 'presentSince' | 'leaveUntil' | 'leaveDayPart'>

/** Absent today: on leave or not clocked in. Assigning to them shows a hint. */
export function isBoardPresenceAbsent(presence: Pick<BoardPresence, 'presenceStatus'> | undefined): boolean {
  return presence?.presenceStatus === 'ON_LEAVE' || presence?.presenceStatus === 'NOT_PRESENT'
}

export function boardPresenceText(t: TFunction<'workshop'>, presence: BoardPresence): string {
  switch (presence.presenceStatus) {
    case 'PRESENT':
      return t('board.presence.present', { time: formatTimeInZone(presence.presentSince, resolvedSystemTimeZone()) ?? '' })
    case 'PAUSED':
      return t('board.presence.paused')
    case 'AT_DOCTOR':
      return t('board.presence.atDoctor')
    case 'ON_LEAVE': {
      const date = formatIsoDateOnly(presence.leaveUntil)
      if (presence.leaveDayPart === 'MORNING' || presence.leaveDayPart === 'AFTERNOON') {
        return t('board.presence.onLeaveHalfDay', { date, part: t(`dayPart.${presence.leaveDayPart}`) })
      }
      return t('board.presence.onLeave', { date })
    }
    default:
      return t('board.presence.notPresent')
  }
}

/** Warning shown after assigning to an absent mechanic; null when no hint applies. Shared by board and Cmd+K. */
export function boardAbsentAssignedMessage(
  t: TFunction<'workshop'>,
  name: string,
  presence: BoardPresence | undefined,
): string | null {
  if (!presence || !isBoardPresenceAbsent(presence)) return null
  return t('board.presence.absentAssigned', { name, status: boardPresenceText(t, presence) })
}

const DOT_CLASS: Record<BoardPresence['presenceStatus'], string> = {
  UNKNOWN: 'bg-muted-foreground/60',
  PRESENT: 'bg-success',
  PAUSED: 'bg-warning',
  AT_DOCTOR: 'bg-warning',
  ON_LEAVE: 'bg-destructive',
  NOT_PRESENT: 'bg-muted-foreground/60',
}

export function boardPresenceDotClass(status: BoardPresence['presenceStatus']): string {
  return DOT_CLASS[status]
}
