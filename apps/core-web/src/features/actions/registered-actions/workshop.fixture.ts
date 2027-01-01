import { createPlannerDayListPrintAction } from '@/features/workshop/planner/planner-day-list-actions'
import type { TFunction } from 'i18next'

import { createOrderBillToAction } from '../bill-to-actions'
import { createOrderPartyChangeAction } from '../work-order-party-actions'
import { createApplyClockedHoursAction } from '../apply-clocked-hours-actions'
import { createBoardReassignAction } from '../workshop-board-actions'
import { createBookingRequestActions } from '../booking-request-actions'
import { createMechanicFindingAdoptAction, createMechanicFindingAnswerActions, createMechanicFindingPhoneAction } from '../mechanic-finding-actions'
import { createWorkOrderCreateAction, createWorkshopDiscountAllAction } from '../page-control-actions'
import { createPayerApprovalActions } from '../payer-approval-actions'
import { createOrderDocumentAddActions, createOrderDocumentRowActions } from '../order-document-actions'
import { createPlannerNavActions } from '../planner-nav-actions'
import { createCoreLinesAction } from '../core-line-actions'
import { createTaskCostBearerAction } from '../task-cost-bearer-actions'
import { createTaskMandatoryAction } from '../task-mandatory-actions'
import { createTaskMechanicAction } from '../task-mechanic-actions'
import { createLineMarkActions, createLineOrderActions, createTaskOrderActions } from '../task-order-actions'
import { createBulkServiceAdvisorAction, createServiceAdvisorAction } from '../service-advisor-actions'
import { createTaskPayerAction } from '../task-payer-actions'
import { createTaskLaborCorrectAction } from '../task-labor-correct-actions'
import { createWarrantyApprovalActions } from '../warranty-approval-actions'
import { createWarrantyClaimActions } from '../warranty-claim-actions'
import { createClaimDocumentActions, createClaimDocumentRowActions } from '../warranty-claim-document-actions'
import { createWorkOrderDetailActions } from '../work-order-detail-actions'
import { createWorkOrderContactActions, createWorkOrderContactStepActions } from '../work-order-contact-actions'
import { createWorkOrderCarAwayActions } from '../work-order-car-away-actions'
import { createWorkOrderCheckoutPayAction } from '../work-order-checkout-pay-action'
import { createWorkOrderCreditLimitActions } from '../work-order-credit-limit-actions'
import { createWorkOrderHandoverActions } from '../work-order-handover-actions'
import { createWorkOrderMeasurementActions } from '../work-order-measurement-actions'
import { createWorkOrderReadyEmailActions } from '../work-order-ready-email-actions'
import { createWorkOrderRescheduleNoticeActions } from '../work-order-reschedule-notice-actions'
import { createWorkshopOrderRowActions } from '../work-order-row-actions'
import { createWorkOrderSwitchSiteAction } from '../work-order-switch-site-action'
import { createWorkshopOrderUndoNotesAction } from '../work-order-undo-notes-action'
import { createWorkshopCommandActions } from '../workshop-command-actions'
import { createWorkshopKpiExportActions } from '../workshop-kpi-actions'

const tWorkshop = ((key: string) => key) as TFunction<'workshop'>
const tReports = ((key: string) => key) as TFunction<'reports'>

export const registeredWorkshopActions = () => [
  createPlannerDayListPrintAction('Print'),
  createApplyClockedHoursAction('Apply clocked time'),
  ...createBookingRequestActions(tWorkshop),
  createMechanicFindingAdoptAction('Adopt'),
  ...createMechanicFindingAnswerActions({ accept: 'Accept finding', reject: 'Reject finding' }),
  createMechanicFindingPhoneAction('Answer by phone'),
  createOrderBillToAction(tWorkshop),
  createOrderPartyChangeAction(tWorkshop, 'customer'),
  createOrderPartyChangeAction(tWorkshop, 'vehicle'),
  createBoardReassignAction('Reassign orders', 'Reassign orders of a mechanic'),
  ...createPayerApprovalActions(tWorkshop),
  ...createOrderDocumentAddActions(tWorkshop),
  ...createOrderDocumentRowActions(tWorkshop),
  ...createPlannerNavActions(tWorkshop),
  createCoreLinesAction('Core / deposit'),
  createTaskCostBearerAction([], false, { action: 'Cost bearer', bearers: { CUSTOMER: 'c', WARRANTY: 'w', GOODWILL: 'g', INTERNAL: 'i' } }),
  createTaskMandatoryAction([], false, { action: 'Required task', require: (title) => title, release: (title) => title }),
  createServiceAdvisorAction(null, false, [], { action: 'Service advisor', none: 'No service advisor' }),
  createBulkServiceAdvisorAction(tWorkshop),
  createTaskMechanicAction([], false, [], { action: 'Task mechanic', likeOrder: 'Like order' }),
  ...createTaskOrderActions([], false, { action: 'Move task', up: 'Up', down: 'Down' }),
  ...createLineOrderActions([], false, { copy: 'Copy line', move: 'Move line', up: 'Up', down: 'Down' }),
  ...createLineMarkActions([], false, { free: 'Free of charge', unfree: 'Remove free of charge', fitment: 'Fitment checked' }),
  createTaskPayerAction([], false, undefined, { action: 'Change payer', reset: 'Use proposal' }),
  createTaskLaborCorrectAction([], { action: 'Correct task time', entry: () => '' }),
  ...createWarrantyApprovalActions(tWorkshop),
  ...createWarrantyClaimActions(tWorkshop),
  ...createClaimDocumentActions(tWorkshop, { open: true, hasFiles: true }),
  ...createClaimDocumentRowActions(tWorkshop),
  createWorkOrderCreateAction(tWorkshop),
  ...createWorkOrderDetailActions(tWorkshop),
  ...createWorkOrderHandoverActions(tWorkshop),
  createWorkOrderCheckoutPayAction(tWorkshop('checkoutPay.pay')),
  ...createWorkOrderContactActions(tWorkshop),
  ...createWorkOrderContactStepActions(tWorkshop),
  ...createWorkOrderCarAwayActions(tWorkshop),
  ...createWorkOrderCreditLimitActions(tWorkshop),
  ...createWorkOrderMeasurementActions(tWorkshop),
  ...createWorkOrderReadyEmailActions(tWorkshop),
  ...createWorkOrderRescheduleNoticeActions(tWorkshop),
  createWorkOrderSwitchSiteAction(tWorkshop, 'Wien'),
  ...createWorkshopCommandActions(tWorkshop),
  ...Object.values(createWorkshopKpiExportActions(tReports)),
  ...createWorkshopOrderRowActions(tWorkshop),
  createWorkshopOrderUndoNotesAction(tWorkshop),
  createWorkshopDiscountAllAction(tWorkshop),
]
