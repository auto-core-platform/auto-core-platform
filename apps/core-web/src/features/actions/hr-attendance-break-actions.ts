import type { TFunction } from 'i18next'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** The break state of the day on screen. */
export type AttendanceBreakRecord = { breakMissing: boolean }

export type AttendanceBreakContext = { onAddBreak: () => void }

export function createAttendanceAddBreakAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<AttendanceBreakRecord, AttendanceBreakContext> {
  return {
    id: ENTITY_ACTION_IDS.hrAttendanceAddBreak,
    label: t('clock.summary.addBreak'),
    isAllowed: (access) => can(access, 'hr.attendance.punch'),
    isEnabled: (record) => record.breakMissing,
    run: (_record, { onAddBreak }) => onAddBreak(),
  }
}
