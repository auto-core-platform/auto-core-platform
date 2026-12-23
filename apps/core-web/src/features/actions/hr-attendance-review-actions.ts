import type { TFunction } from 'i18next'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** The flagged shift entries on screen; Cmd+K offers one "confirm" child per entry. */
export type AttendanceReviewRecord = {
  items: readonly { eventId: string; summary: string }[]
}

export type AttendanceReviewContext = {
  onConfirm: (eventId: string) => void
}

export function attendanceReviewActionId(eventId: string): string {
  return `${ENTITY_ACTION_IDS.hrAttendanceConfirmReview}.${eventId}`
}

export function createAttendanceConfirmReviewAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<AttendanceReviewRecord, AttendanceReviewContext> {
  return {
    id: ENTITY_ACTION_IDS.hrAttendanceConfirmReview,
    label: t('clock.review.confirm'),
    isAllowed: (access) => can(access, 'hr.attendance.punch'),
    isEnabled: (record) => record.items.length > 0,
    // Only the per-entry children confirm something.
    run: () => {},
    children: (record) => record.items.map(({ eventId, summary }) => ({
      id: attendanceReviewActionId(eventId),
      label: `${t('clock.review.confirm')}: ${summary}`,
      run: (_record: AttendanceReviewRecord, { onConfirm }: AttendanceReviewContext) => onConfirm(eventId),
    })),
  }
}
