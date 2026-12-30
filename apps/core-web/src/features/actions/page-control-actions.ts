import type { TFunction } from 'i18next'
import {
  BookmarkPlus,
  CheckCheck,
  CircleCheck,
  FilePlus,
  ListChecks,
  Mail,
  Plus,
  Printer,
  RotateCw,
  Star,
  Trash2,
  X,
  Check,
  Save,
  RotateCcw,
  CalendarCheck,
  Percent,
  UserRoundPen,
} from 'lucide-react'

import { can, canAny } from '@/access/access'
import { canCreateWorkshopEntry } from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'

/**
 * Registry definitions of page controls that used to be plain buttons (AUT-2724, ADR-0036): the page button
 * (`RegistryActionButton`) and the Cmd+K entry run the same definition.
 */

export type RunContext = { run: () => void }

export type PageControlRecord = { id: string; enabled: boolean }

/** `workOrder.create`: opens the new-order dialog or sheet of the order list and the planner. */
export function createWorkOrderCreateAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<object, { openCreate: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.workOrderCreate,
    kind: 'dialog',
    label: t('orders.list.newOrder'),
    icon: Plus,
    isAllowed: canCreateWorkshopEntry,
    isEnabled: () => true,
    run: (_record, { openCreate }) => openCreate(),
  }
}

/** `workOrder.completeCheckIn`: finishes the check-in (signature, acknowledgement) and returns to the order. */
export function createCompleteCheckInAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderCompleteCheckIn,
    kind: 'run',
    label: t('checkIn.complete.action'),
    paletteLabel: t('checkIn.complete.paletteAction'),
    icon: CircleCheck,
    isAllowed: (access) => can(access, 'workshop.check_in.complete'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.printCheckInProtocol`: prints the customer copy of the completed check-in. */
export function createPrintCheckInProtocolAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderPrintCheckInProtocol,
    kind: 'run',
    label: t('checkIn.protocol.print'),
    paletteLabel: t('checkIn.protocol.printPalette'),
    icon: Printer,
    isAllowed: (access) => can(access, 'workshop.check_in.read'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.emailCheckInProtocol`: opens the question whether to mail the customer copy. */
export function createEmailCheckInProtocolAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderEmailCheckInProtocol,
    kind: 'dialog',
    label: t('checkIn.protocol.email'),
    paletteLabel: t('checkIn.protocol.emailPalette'),
    icon: Mail,
    isAllowed: (access) => can(access, 'workshop.check_in.complete'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.addCheckInAddendum`: opens the dialog for an addition to the completed check-in. */
export function createAddCheckInAddendumAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderAddCheckInAddendum,
    kind: 'dialog',
    label: t('checkIn.addendum.add'),
    paletteLabel: t('checkIn.addendum.addPalette'),
    icon: FilePlus,
    isAllowed: (access) => can(access, 'workshop.check_in.complete'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.retryCheckInCreate`: sends the failed check-in creation again. */
export function createRetryCheckInCreateAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderRetryCheckInCreate,
    kind: 'run',
    label: t('checkIn.actions.retry'),
    paletteLabel: t('checkIn.actions.retryCreatePalette'),
    icon: RotateCw,
    isAllowed: (access) => can(access, 'workshop.check_in.create'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.confirmCheckInOdometer`: saves an odometer reading that is 0 or lower than the last one. */
export function createConfirmCheckInOdometerAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderConfirmCheckInOdometer,
    kind: 'run',
    label: t('checkIn.odometer.confirm'),
    paletteLabel: t('checkIn.odometer.confirmPalette'),
    icon: Check,
    isAllowed: (access) => can(access, 'workshop.check_in.edit'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.retryCheckInUploads`: sends the queued check-in photos to the server again. */
export function createRetryCheckInUploadsAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderRetryCheckInUploads,
    kind: 'run',
    label: t('checkIn.actions.retry'),
    paletteLabel: t('checkIn.actions.retryUploadsPalette'),
    icon: RotateCw,
    isAllowed: (access) => can(access, 'workshop.check_in.media.upload'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** `workOrder.retryCheckInPhotoSelection`: queues picked photos again that the device could not take. */
export function createRetryCheckInPhotoSelectionAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    ...createRetryCheckInUploadsAction(t),
    id: ENTITY_ACTION_IDS.workOrderRetryCheckInPhotoSelection,
    label: t('checkIn.actions.retryPhotoSelection'),
    paletteLabel: t('checkIn.actions.retryPhotoSelectionPalette'),
  }
}

/** `workOrder.removeRejectedCheckInPhotos`: discards the queued photos the API refused. */
export function createRemoveRejectedCheckInPhotosAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderRemoveRejectedCheckInPhotos,
    kind: 'run',
    label: t('checkIn.actions.removeRejectedPhotos'),
    paletteLabel: t('checkIn.actions.removeRejectedPhotosPalette'),
    icon: Trash2,
    isAllowed: (access) => can(access, 'workshop.check_in.media.upload'),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

function createFormAction(
  id: string,
  label: string,
  icon: EntityActionDefinition<PageControlRecord, RunContext>['icon'],
  isAllowed: EntityActionDefinition<PageControlRecord, RunContext>['isAllowed'],
  paletteLabel?: string,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return {
    id,
    kind: 'run',
    label,
    paletteLabel,
    icon,
    isAllowed,
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

const canEditPurchaseBill = (access: Parameters<typeof can>[0]) =>
  canAny(access, ['purchase.invoice.create', 'purchase.invoice.update'])

/** `purchaseBill.createDraft`, `purchaseBill.addLine` and `purchaseBill.takeAllDeliveries` of the vendor bill form. */
export function createPurchaseBillFormActions(t: TFunction<'finance'>) {
  return {
    createDraft: createFormAction(
      ENTITY_ACTION_IDS.purchaseBillCreateDraft,
      t('actions.createDraft'),
      FilePlus,
      (access) => can(access, 'purchase.invoice.create'),
    ),
    createAndPost: createFormAction(
      ENTITY_ACTION_IDS.purchaseBillCreateAndPost,
      t('purchaseBills.form.createAndPost'),
      FilePlus,
      (access) => can(access, 'purchase.invoice.create') && can(access, 'purchase.invoice.post'),
    ),
    addLine: createFormAction(
      ENTITY_ACTION_IDS.purchaseBillAddLine,
      t('purchaseOrders.detail.addButton'),
      Plus,
      canEditPurchaseBill,
      t('purchaseBills.form.addLineAction'),
    ),
    takeAllDeliveries: createFormAction(
      ENTITY_ACTION_IDS.purchaseBillTakeAllDeliveries,
      t('purchaseBills.form.takeAllDeliveries'),
      ListChecks,
      canEditPurchaseBill,
      t('purchaseBills.form.takeAllDeliveriesAction'),
    ),
  }
}

/** `salesOrder.finishCreate`: creates the new customer order or quote. */
export function createSalesOrderFinishAction(
  t: TFunction<'sales'>,
  isQuote = false,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.salesOrderFinishCreate,
    t(isQuote ? 'orders.create.doneQuote' : 'orders.create.done'),
    CircleCheck,
    (access) => can(access, 'sales.order.create'),
  )
}

/** `salesOrder.discountAllLines`: the typed percentage on every line of the order form. */
export function createSalesOrderDiscountAllAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.salesOrderDiscountAll,
    t('orders.discounts.apply'),
    Percent,
    // The lines card also edits existing orders.
    (access) => canAny(access, ['sales.order.create', 'sales.order.update']),
    t('orders.discounts.allLabel'),
  )
}

/** `workshopOrder.discountAllLines`: the typed discount on every line of the order (AUT-3889). */
export function createWorkshopDiscountAllAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.workshopOrderDiscountAll,
    t('orderDiscount.apply'),
    Percent,
    (access) => can(access, 'workshop.task.lines.edit'),
    t('orderDiscount.label'),
  )
}

/** `salesOrder.changeCustomer`: opens the customer search of a stored order without an invoice. */
export function createSalesOrderChangeCustomerAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.salesOrderChangeCustomer,
    t('orders.detail.change'),
    UserRoundPen,
    (access) => can(access, 'sales.order.update'),
    t('orders.detail.changeCustomer'),
  )
}

/** `salesOrder.retrySave`: sends the lines of the order again after a failed save. */
export function createSalesOrderRetrySaveAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.salesOrderRetrySave,
    t('orders.detail.retrySave'),
    RotateCw,
    (access) => can(access, 'sales.order.update'),
  )
}

/** `salesOrder.saveOwnChanges`: saves the merged lines after another person changed the order. */
export function createSalesOrderSaveOwnChangesAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.salesOrderSaveOwnChanges,
    t('orders.detail.conflict.save'),
    Save,
    (access) => can(access, 'sales.order.update'),
  )
}

/** `savedView.saveCurrent`: "Save as sidebar view" of the current list. */
export function createSaveCurrentViewAction(
  t: TFunction<'common'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.savedViewSaveCurrent,
    t('savedViews.saveButton'),
    BookmarkPlus,
    () => true,
  )
}

/** `dashboard.addCurrentList`: pins the current list as a dashboard widget. */
export function createAddCurrentListToDashboardAction(
  t: TFunction<'common'>,
): EntityActionDefinition<PageControlRecord, RunContext> {
  return createFormAction(
    ENTITY_ACTION_IDS.dashboardAddCurrentList,
    t('dashboard.addToDashboard'),
    Star,
    () => true,
  )
}

export type RemovableLine = { key: string; label: string; description?: string }
export type LineRemoveRecord = { id: string; lines: RemovableLine[] }
export type LineRemoveContext = { removeLine: (key: string) => void }

/** The child id of one line, as the page button and the palette entry use it. */
export function lineRemoveChildId(actionId: string, key: string): string {
  return `${actionId}.${key.replace(/[^a-zA-Z0-9]/g, '') || 'item'}`
}

/** One "remove" action whose children are the removable lines (positions, widgets) currently on screen. */
export function createLineRemoveAction(
  id: string,
  label: string,
  optionLabel: (line: RemovableLine, index: number) => string,
  isAllowed: EntityActionDefinition<LineRemoveRecord, LineRemoveContext>['isAllowed'],
): EntityActionDefinition<LineRemoveRecord, LineRemoveContext> {
  return {
    id,
    kind: 'run',
    label,
    icon: Trash2,
    isAllowed,
    isEnabled: (record) => record.lines.length > 0,
    children: (record): EntityActionChild<LineRemoveRecord, LineRemoveContext>[] =>
      record.lines.map((line, index) => ({
        id: lineRemoveChildId(id, line.key),
        label: optionLabel(line, index),
        icon: Trash2,
        run: (_record: LineRemoveRecord, context: LineRemoveContext) => context.removeLine(line.key),
      })),
    run: () => undefined,
  }
}

/** `purchaseBill.applyPaymentTerm`: the due date of the supplier's terms instead of the typed one. */
export function createPurchaseBillApplyPaymentTermAction(t: TFunction<'finance'>) {
  return createFormAction(
    ENTITY_ACTION_IDS.purchaseBillApplyPaymentTerm,
    t('purchaseBills.form.applyPaymentTermAction'),
    CalendarCheck,
    canEditPurchaseBill,
  )
}

export function createPurchaseBillRemoveLineAction(t: TFunction<'finance'>) {
  return createLineRemoveAction(
    ENTITY_ACTION_IDS.purchaseBillRemoveLine,
    t('purchaseBills.form.removeLineAction'),
    (line, index) => t('purchaseBills.form.lineOption', { index: index + 1, label: line.label }),
    canEditPurchaseBill,
  )
}

export function createSalesOrderRemoveLineAction(t: TFunction<'sales'>) {
  return createLineRemoveAction(
    ENTITY_ACTION_IDS.salesOrderRemoveLine,
    t('orders.create.removeLineAction'),
    (line, index) => t('orders.create.lineOption', { index: index + 1, label: line.label }),
    // The lines card also edits existing orders, so either permission may remove a line.
    (access) => canAny(access, ['sales.order.create', 'sales.order.update']),
  )
}

/** `workOrder.removeCheckInPhoto`: the "x" of each photo of an unsigned check-in. */
export function createCheckInPhotoRemoveAction(t: TFunction<'workshop'>) {
  return createLineRemoveAction(
    ENTITY_ACTION_IDS.workOrderRemoveCheckInPhoto,
    t('checkIn.media.removeAction'),
    (_line, index) => t('checkIn.media.removeOption', { index: index + 1 }),
    (access) => can(access, 'workshop.check_in.edit'),
  )
}

export function createDashboardWidgetRemoveAction(t: TFunction<'common'>) {
  return createLineRemoveAction(
    ENTITY_ACTION_IDS.dashboardWidgetRemove,
    t('dashboard.removeWidgetAction'),
    (line) => line.label,
    () => true,
  )
}

export type AgentProposalDecisionRecord = { id: string; proposals: RemovableLine[] }
export type AgentProposalDecisionContext = { decide: (key: string) => void }

function createDecisionAction(
  id: string,
  label: string,
  icon: EntityActionDefinition<AgentProposalDecisionRecord, AgentProposalDecisionContext>['icon'],
  isAllowed: EntityActionDefinition<AgentProposalDecisionRecord, AgentProposalDecisionContext>['isAllowed'],
): EntityActionDefinition<AgentProposalDecisionRecord, AgentProposalDecisionContext> {
  return {
    id,
    kind: 'run',
    label,
    icon,
    isAllowed,
    isEnabled: (record) => record.proposals.length > 0,
    children: (record): EntityActionChild<AgentProposalDecisionRecord, AgentProposalDecisionContext>[] =>
      record.proposals.map((proposal) => ({
        id: lineRemoveChildId(id, proposal.key),
        label: proposal.label,
        description: proposal.description,
        icon,
        run: (_record: AgentProposalDecisionRecord, context: AgentProposalDecisionContext) =>
          context.decide(proposal.key),
      })),
    run: () => undefined,
  }
}

/**
 * `agentProposal.approve`, `.reject` and `.complete` (manual-only) take the pending proposals that can be
 * decided as children, `agentProposal.resubmit` the expired ones.
 */
export function createAgentProposalDecisionActions(t: TFunction<'agent'>) {
  return {
    approve: createDecisionAction(
      ENTITY_ACTION_IDS.agentProposalApprove,
      t('approvals.approveProposalAction'),
      CheckCheck,
      (access) => can(access, 'agent.proposal.apply'),
    ),
    reject: createDecisionAction(
      ENTITY_ACTION_IDS.agentProposalReject,
      t('approvals.rejectProposalAction'),
      X,
      (access) => can(access, 'agent.proposal.reject'),
    ),
    resubmit: createDecisionAction(
      ENTITY_ACTION_IDS.agentProposalResubmit,
      t('approvals.resubmitProposalAction'),
      RotateCcw,
      (access) => can(access, 'agent.proposal.submit'),
    ),
    complete: createDecisionAction(
      ENTITY_ACTION_IDS.agentProposalComplete,
      t('approvals.completeProposalAction'),
      CheckCheck,
      (access) => can(access, 'agent.proposal.apply'),
    ),
  }
}
