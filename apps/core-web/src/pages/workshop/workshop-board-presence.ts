import type { TFunction } from 'i18next'
import type { WorkshopResourcesResponse } from '@/api/workshop'
import { todayInputValue } from '@/lib/date-utils'
import { formatIsoDateOnly, formatTimeInZone, resolvedSystemTimeZone } from '@/lib/format'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import { BOARD_TIME_ZONE } from './useBoardDay'

type Mechanic = WorkshopResourcesResponse['mechanics'][number]

/** Today's presence of a mechanic as the resources endpoint reports it (AUT-1868). */
export type BoardPresence = Pick<Mechanic, 'presenceStatus' | 'presentSince' | 'leaveUntil' | 'leaveDayPart'>

/** Absent today: on leave or not clocked in. Assigning to them shows a hint. */
export function isBoardPresenceAbsent(presence: Pick<BoardPresence, 'presenceStatus'> | undefined): boolean {
  return presence?.presenceStatus === 'ON_LEAVE' || presence?.presenceStatus === 'NOT_PRESENT'
}

/** Leave end on the board: "23.12." in the running year, with the year otherwise (AUT-3751). */
function leaveUntilDate(leaveUntil: string | null): string {
  const date = formatIsoDateOnly(leaveUntil)
  return leaveUntil?.slice(0, 4) === todayInputValue().slice(0, 4) ? date.slice(0, -4) : date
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
      const date = leaveUntilDate(presence.leaveUntil)
      if (presence.leaveDayPart === 'MORNING' || presence.leaveDayPart === 'AFTERNOON') {
        return t('board.presence.onLeaveHalfDay', { date, part: t(`dayPart.${presence.leaveDayPart}`) })
      }
      return t('board.presence.onLeave', { date })
    }
    default:
      return t('board.presence.notPresent')
  }
}

/** True when the appointment lies after the absence: the leave end, or today for someone not clocked in yet. */
function isBackForAppointment(presence: BoardPresence, scheduledStartAt: string | null | undefined): boolean {
  if (!scheduledStartAt) return false
  const lastAbsentDay = presence.presenceStatus === 'ON_LEAVE' ? presence.leaveUntil : formatLocalDateInZone(new Date(), BOARD_TIME_ZONE)
  return lastAbsentDay !== null && formatLocalDateInZone(new Date(scheduledStartAt), BOARD_TIME_ZONE) > lastAbsentDay
}

/** Warning shown after assigning to an absent mechanic; null when no hint applies. Shared by board and Cmd+K. */
export function boardAbsentAssignedMessage(
  t: TFunction<'workshop'>,
  name: string,
  presence: BoardPresence | undefined,
  /** The order's appointment, if it has one: no hint when the mechanic is back by then. */
  order?: { scheduledStartAt?: string | null },
): string | null {
  if (!presence || !isBoardPresenceAbsent(presence) || isBackForAppointment(presence, order?.scheduledStartAt)) return null
  const key = presence.presenceStatus === 'ON_LEAVE' ? 'board.presence.leaveAssigned' : 'board.presence.absentAssigned'
  return t(key, { name, status: boardPresenceText(t, presence) })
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
