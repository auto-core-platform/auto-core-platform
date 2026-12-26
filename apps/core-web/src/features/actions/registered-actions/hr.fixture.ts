import type { TFunction } from 'i18next'

import {
  createHrEmployeeActions,
  createHrEmployeeDeactivateAction,
  createHrEmployeeLeaveActions,
  createHrLeaveCancelAction,
  createHrLeaveEditAction,
  createHrLeavePageActions,
  createHrMonthExportActions,
} from '../hr-actions'
import {
  createHrLeaveCarryoverAction,
  createHrLeaveForfeitAction,
  createHrLeaveForfeitRevertAction,
  createHrLeaveRemindAction,
} from '../hr-leave-year-end-actions'
import { createAttendanceAddBreakAction } from '../hr-attendance-break-actions'
import {
  createAttendanceRequestAction,
  createAttendanceRequestDecisionActions,
} from '../hr-attendance-request-actions'
import { createAttendanceConfirmReviewAction } from '../hr-attendance-review-actions'
import {
  createHrLeaveApproveAction,
  createHrLeaveNoticeDismissAction,
  createHrLeaveRejectAction,
} from '../hr-leave-decision-actions'

const t = ((key: string) => key) as TFunction<'hr'>

export const registeredHrActions = () => [
  createAttendanceAddBreakAction(t),
  createAttendanceConfirmReviewAction(t),
  createAttendanceRequestAction(t),
  // Decision actions carry the request id as a child segment; without one they have the registry ids.
  ...Object.values(createAttendanceRequestDecisionActions(t, { id: '', summary: '' })),
  ...Object.values(createHrEmployeeActions(t)),
  createHrEmployeeDeactivateAction(t),
  ...Object.values(createHrEmployeeLeaveActions(t)),
  createHrLeaveApproveAction(t),
  createHrLeaveCancelAction(t),
  createHrLeaveEditAction(t),
  createHrLeaveCarryoverAction(t),
  createHrLeaveForfeitAction(t),
  createHrLeaveForfeitRevertAction(t),
  createHrLeaveRemindAction(t),
  createHrLeaveNoticeDismissAction(t),
  ...Object.values(createHrLeavePageActions(t)),
  createHrLeaveRejectAction(t),
  ...Object.values(createHrMonthExportActions(t)),
]
