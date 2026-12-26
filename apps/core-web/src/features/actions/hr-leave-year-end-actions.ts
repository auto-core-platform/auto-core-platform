import type { TFunction } from 'i18next'

import { can, type Access } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

const canEditLeaveBalance = (access: Access) => can(access, 'hr.leave_balance.update')

export function createHrLeaveCarryoverAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<{ id: string; ready: boolean }, { onCarryover: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveCarryover,
    kind: 'run',
    label: t('leave.yearEnd.applyAll'),
    isAllowed: canEditLeaveBalance,
    isEnabled: (record) => record.ready,
    whenUnavailable: 'disable',
    run: (_record, { onCarryover }) => onCarryover(),
  }
}

export function createHrLeaveRemindAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<{ id: string }, { onRemind: (employeeId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveRemind,
    kind: 'run',
    label: t('leave.yearEnd.remind'),
    isAllowed: canEditLeaveBalance,
    isEnabled: () => true,
    run: (record, { onRemind }) => onRemind(record.id),
  }
}

export type HrLeaveForfeitRecord = {
  id: string
  employeeId: string
  originYear: number
  minutes: number
  /** "Max Muster, 2024: 3 Tage", named in the question. */
  summary: string
}

export function createHrLeaveForfeitAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<HrLeaveForfeitRecord, { onForfeit: (record: HrLeaveForfeitRecord, reason: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveForfeit,
    kind: 'run',
    label: t('leave.yearEnd.forfeit'),
    destructive: true,
    confirm: ({ summary }) => ({
      title: t('leave.yearEnd.forfeitTitle'),
      description: summary,
      confirmLabel: t('leave.yearEnd.forfeit'),
      reason: { label: t('leave.yearEnd.reason'), placeholder: t('leave.yearEnd.reasonPlaceholder'), maxLength: 500, required: true },
    }),
    isAllowed: canEditLeaveBalance,
    isEnabled: () => true,
    run: (record, { onForfeit }, input) => {
      if (input?.reason) onForfeit(record, input.reason)
    },
  }
}

export function createHrLeaveForfeitRevertAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<{ id: string }, { onRevert: (id: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveForfeitRevert,
    kind: 'run',
    label: t('leave.yearEnd.revert'),
    isAllowed: canEditLeaveBalance,
    isEnabled: () => true,
    run: (record, { onRevert }) => onRevert(record.id),
  }
}
