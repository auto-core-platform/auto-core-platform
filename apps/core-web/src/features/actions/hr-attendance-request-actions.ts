import type { TFunction } from 'i18next'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** Employees ask for their own punches; who may book entries corrects directly instead. */
export function canRequestAttendanceCorrection(access: Access): boolean {
  return can(access, 'hr.self.clock.punch') && !can(access, 'hr.attendance.punch')
}

const canDecide = (access: Access) => can(access, 'hr.attendance.punch')

export function createAttendanceRequestAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<object, { onOpen: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.hrAttendanceRequestCreate,
    kind: 'run',
    label: t('clock.request.open'),
    isAllowed: canRequestAttendanceCorrection,
    isEnabled: () => true,
    run: (_record, { onOpen }) => onOpen(),
  }
}

export type AttendanceRequestDecisionContext = {
  onApprove: (id: string) => void
  onReject: (id: string, reason: string) => void
}

/** Approve and reject for one open request; the id in the action id keeps one Cmd+K entry per request. */
export function createAttendanceRequestDecisionActions(
  t: TFunction<'hr'>,
  request: { id: string; summary: string },
): {
  approve: EntityActionDefinition<object, AttendanceRequestDecisionContext>
  reject: EntityActionDefinition<object, AttendanceRequestDecisionContext>
} {
  const compact = request.id.replace(/[^a-zA-Z0-9]/g, '')
  const suffix = compact ? `.${compact}` : ''
  return {
    approve: {
      id: `${ENTITY_ACTION_IDS.hrAttendanceRequestApprove}${suffix}`,
      kind: 'run',
      label: t('clock.request.approve'),
      paletteLabel: `${t('clock.request.approve')}: ${request.summary}`,
      isAllowed: canDecide,
      isEnabled: () => true,
      run: (_record, { onApprove }) => onApprove(request.id),
    },
    reject: {
      id: `${ENTITY_ACTION_IDS.hrAttendanceRequestReject}${suffix}`,
      kind: 'run',
      label: t('clock.request.reject'),
      paletteLabel: `${t('clock.request.reject')}: ${request.summary}`,
      destructive: true,
      confirm: () => ({
        title: t('clock.request.rejectTitle'),
        description: request.summary,
        confirmLabel: t('clock.request.reject'),
        reason: { label: t('clock.request.rejectReason'), maxLength: 500, required: true },
      }),
      isAllowed: canDecide,
      isEnabled: () => true,
      run: (_record, { onReject }, input) => {
        if (input?.reason) onReject(request.id, input.reason)
      },
    },
  }
}
