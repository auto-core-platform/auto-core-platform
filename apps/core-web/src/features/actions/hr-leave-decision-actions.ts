import type { TFunction } from 'i18next'

import { canManageHr } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** One open leave request as the approve/reject actions see it. */
export type HrLeaveDecisionRecord = {
  id: string
  /** "Max Muster, 09.12.–11.12." (named in the question). */
  summary: string
  /** Only an open request can be decided. */
  open: boolean
}

export type HrLeaveDecisionContext = {
  onApprove: (id: string) => void
  onReject: (id: string, reason: string) => void
}

export function createHrLeaveApproveAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<HrLeaveDecisionRecord, HrLeaveDecisionContext> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveApprove,
    kind: 'run',
    label: t('leave.pending.approve'),
    isAllowed: canManageHr,
    isEnabled: (record) => record.open,
    run: (record, { onApprove }) => onApprove(record.id),
  }
}

export function createHrLeaveRejectAction(
  t: TFunction<'hr'>,
): EntityActionDefinition<HrLeaveDecisionRecord, HrLeaveDecisionContext> {
  return {
    id: ENTITY_ACTION_IDS.hrLeaveReject,
    kind: 'run',
    label: t('leave.pending.reject'),
    destructive: true,
    confirm: ({ summary }) => ({
      title: t('leave.pending.rejectTitle'),
      description: summary,
      confirmLabel: t('leave.pending.reject'),
      reason: { label: t('leave.pending.rejectReasonLabel'), placeholder: t('leave.pending.rejectReasonPlaceholder'), maxLength: 500, required: true },
    }),
    isAllowed: canManageHr,
    isEnabled: (record) => record.open,
    run: (record, { onReject }, input) => {
      if (input?.reason) onReject(record.id, input.reason)
    },
  }
}
