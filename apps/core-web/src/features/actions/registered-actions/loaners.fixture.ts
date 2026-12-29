import type { TFunction } from 'i18next'

import {
  createLoanerBookingActions,
  createLoanerBookingPrintAction,
  createLoanerProtocolPdfActions,
  createLoanerFleetActions,
} from '../loaner-actions'
import { createLoanerDamageActions } from '../loaner-damage-actions'
import { createLoanerFeeActions } from '../loaner-fee-actions'
import { createLoanerHistoryActions } from '../loaner-history-actions'
import { createWorkOrderLoanerBookAction, createWorkOrderLoanerMatchPickupAction } from '../work-order-loaner-actions'

const t = ((key: string) => key) as TFunction<'workshop'>

export const registeredLoanersActions = () => [
  ...createLoanerBookingActions(t),
  createLoanerBookingPrintAction(t),
  ...createLoanerDamageActions(t),
  ...createLoanerProtocolPdfActions(t),
  ...createLoanerFeeActions(t),
  ...createLoanerFleetActions(t),
  ...createLoanerHistoryActions(t),
  createWorkOrderLoanerBookAction(t),
  createWorkOrderLoanerMatchPickupAction(t),
]
