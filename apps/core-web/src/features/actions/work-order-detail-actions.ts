import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import {
  CircleCheckBig,
  Eye,
  FileCheck2,
  FilePlus2,
  FileText,
  ListPlus,
  MinusCircle,
  PackagePlus,
  Receipt,
  RefreshCw,
  Pencil,
  Search,
  ShieldCheck,
  ShieldQuestion,
  ShoppingCart,
  Trash2,
  Undo2,
  CircleStop, XCircle,
} from 'lucide-react'

import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { cancelBlock, isAbortOffered } from '@/features/workshop/order-status-menu'
import {
  canInvoiceWorkshopOrder,
  canUpdateWorkshopOrder,
  canManageWorkshopTasks,
  canOpenBackOfficeDetail,
  isWorkshopOrderLockedStatus,
} from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type WorkOrderNoticeTarget = { id: string; label: string }

/** What the work order detail actions read: the order, plus the invoice state the checkout knows on the page. */
export type WorkOrderDetailRecord = Pick<WorkshopOrder, 'id' | 'status' | 'invoice'> & {
  /** Order purpose; stock preparation cannot be cancelled. Unknown in the palette. */
  purpose?: string | null
  /** AUT-3915: the order came from an accepted appointment that can be put back. */
  intakeUndoOffered?: boolean
  cancelReopenOffered?: boolean
  tasks?: (Pick<WorkshopTask, 'id' | 'title'> & Partial<Pick<WorkshopTask, 'status' | 'cost_bearer' | 'lineItems'>>)[] | null
  /** Status of the linked invoice once the page loaded it. Unknown (undefined) in the palette. */
  invoiceStatus?: string | null
  /** Draft invoice created in the checkout before the order refetch links it. */
  checkoutInvoiceId?: string | null
  /** The checkout panel is open on the page: it can still be closed after the order got invoiced. */
  isCheckoutOpen?: boolean
  /** AUT-3894: the order against the intake approval limit; the page footer shows it. */
  approvalLimit?: WorkshopOrder['approvalLimitCheck']
  /** Open campaigns and recalls of the vehicle that can still become a task on this order. */
  noticeTargets?: WorkOrderNoticeTarget[]
}

/** Handlers of the open work order page. Without them (palette) an action opens the page with `?action=<id>`. */
export type WorkOrderDetailPageHandlers = {
  toggleCheckout?: () => void
  requestCancel?: () => void
  requestIntakeUndo?: () => void
  requestReopenCancelled?: () => void
  requestAbort?: () => void
  createDraftInvoice?: () => void
  requestSupplementaryBilling?: () => void
  requestCloseWithoutInvoice?: () => void
  issueInvoice?: () => void
  regenerateDraftInvoice?: () => void
  discardDraftInvoice?: () => void
  previewDraftInvoice?: () => void
  reopenTask?: (taskId: string) => void
  addTask?: () => void
  finishOrder?: () => void
  openFitmentSearch?: (taskId: string) => void
  openPackagePicker?: (taskId: string) => void
  openDeductionDialog?: (taskId: string) => void
  requestDeleteTask?: (taskId: string) => void
  createWarrantyClaim?: () => void
  askWarrantyApproval?: () => void
  addNoticeTask?: (noticeId: string) => void
}

export type WorkOrderDetailActionContext = {
  navigate: NavigateFunction
  page?: WorkOrderDetailPageHandlers
}

export type WorkOrderDetailActionDefinition = EntityActionDefinition<
  WorkOrderDetailRecord,
  WorkOrderDetailActionContext
>
type Child = EntityActionChild<WorkOrderDetailRecord, WorkOrderDetailActionContext>

export function workOrderDetailPath(orderId: string): string {
  return APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
}

export function workOrderWarrantyClaimsPath(orderId: string): string {
  return APP_ROUTE_PATHS.workshopOrderWarrantyClaims.replace(':id', orderId)
}

function openOnPage(context: WorkOrderDetailActionContext, path: string, actionId: string) {
  context.navigate(buildActionDialogHref(path, actionId))
}

function linkedInvoiceId(record: WorkOrderDetailRecord): string | null {
  return record.invoice?.id ?? record.checkoutInvoiceId ?? null
}

/** The footer opens the invoice instead of the checkout once the order is invoiced. */
export function isWorkOrderInvoiceOpenable(record: WorkOrderDetailRecord): boolean {
  return record.status === 'INVOICED' && Boolean(record.invoice?.id)
}

export function canCreateWorkOrderDraftInvoice(record: WorkOrderDetailRecord): boolean {
  return record.status === 'COMPLETED' && !linkedInvoiceId(record)
}

/** AUT-4049: an invoiced customer order can be reopened for an additional invoice. */
export function canBillWorkOrderExtras(record: WorkOrderDetailRecord): boolean {
  return record.status === 'INVOICED' && record.purpose !== 'STOCK_PREP'
}

/** AUT-3911: a completed order whose every line the dealership pays itself. Unknown in the palette. */
export function canCloseWorkOrderWithoutInvoice(record: WorkOrderDetailRecord): boolean {
  if (record.status !== 'COMPLETED' || linkedInvoiceId(record)) return false
  const bearers = (record.tasks ?? []).flatMap((task) =>
    (task.lineItems ?? []).map((line) => line.costBearer ?? task.cost_bearer),
  )
  return bearers.length > 0 && bearers.every((bearer) => bearer === 'INTERNAL')
}

/** The page knows the invoice status; the palette offers it for any linked invoice and the page checks again. */
export function canIssueWorkOrderInvoice(record: WorkOrderDetailRecord): boolean {
  if (!linkedInvoiceId(record) || isWorkshopOrderLockedStatus(record.status)) return false
  return record.invoiceStatus === undefined || record.invoiceStatus === 'DRAFT'
}

/** Mirrors `canDeleteTasks` of the page: a draft locks no task, an issued (or unknown) invoice does (AUT-4051). */
export function canDeleteWorkOrderTasks(record: WorkOrderDetailRecord): boolean {
  if (isWorkshopOrderLockedStatus(record.status)) return false
  return !linkedInvoiceId(record) || record.invoiceStatus === 'DRAFT'
}

function isOrderOpen(record: WorkOrderDetailRecord): boolean {
  return !isWorkshopOrderLockedStatus(record.status)
}

/** Work can be finished while a task is open; the palette cannot see task states, so the page checks again. */
export function canFinishWorkOrder({ status, tasks }: WorkOrderDetailRecord): boolean {
  return (status === 'INTAKE' || status === 'IN_PROGRESS') && (tasks ?? []).some((task) => task.status !== 'DONE')
}

function hasTasks(record: WorkOrderDetailRecord): boolean {
  return (record.tasks?.length ?? 0) > 0
}

/** One child per task. On the page it runs the page handler, from the palette it opens the page with its id. */
function taskChildren(
  parentId: string,
  record: WorkOrderDetailRecord,
  runOnPage: (taskId: string, page: WorkOrderDetailPageHandlers) => void,
): Child[] {
  return (record.tasks ?? []).map((task) => {
    const id = `${parentId}.${sanitizeActionIdSegment(task.id)}`
    return {
      id,
      label: task.title,
      run: (row, context) => {
        if (context.page) runOnPage(task.id, context.page)
        else openOnPage(context, workOrderDetailPath(row.id), id)
      },
    }
  })
}

/** Runs the page handler, or opens the work order page with `?action=<id>` so the page runs it. */
function pageOrLink(
  id: string,
  handler: (page: WorkOrderDetailPageHandlers) => (() => void) | undefined,
  path: (orderId: string) => string = workOrderDetailPath,
) {
  return (record: WorkOrderDetailRecord, context: WorkOrderDetailActionContext) => {
    const run = context.page ? handler(context.page) : undefined
    if (run) run()
    else openOnPage(context, path(record.id), id)
  }
}

/** Cancel is offered before work starts; the palette cannot see started tasks, so the page confirms again. */
export function canCancelWorkOrder(record: WorkOrderDetailRecord): boolean {
  return cancelBlock({ ...record, tasks: (record.tasks ?? []).map((task) => ({ status: task.status ?? 'NOT_STARTED' })) }) === null
}

function cancelAction(t: TFunction<'workshop'>): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderCancel,
    kind: 'dialog',
    label: t('statusMenu.cancel'),
    icon: XCircle,
    isAllowed: (access) => canUpdateWorkshopOrder(access) && canManageWorkshopTasks(access),
    isEnabled: canCancelWorkOrder,
    run: pageOrLink(ENTITY_ACTION_IDS.workOrderCancel, (page) => page.requestCancel),
  }
}

/** AUT-3915: one click back to the appointment, as long as nothing was started; the server re-checks. */
function intakeUndoAction(t: TFunction<'workshop'>): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderIntakeUndo,
    kind: 'run',
    label: t('intakeUndo.action'),
    icon: Undo2,
    isAllowed: (access) => canUpdateWorkshopOrder(access) && canManageWorkshopTasks(access),
    isEnabled: (record) => record.intakeUndoOffered === true && record.status === 'INTAKE',
    run: pageOrLink(ENTITY_ACTION_IDS.workOrderIntakeUndo, (page) => page.requestIntakeUndo),
  }
}

/** AUT-4028 "Storno aufheben": only for a cancellation the server can take back. */
function reopenCancelledAction(t: TFunction<'workshop'>): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderReopenCancelled,
    kind: 'run',
    label: t('cancelUndo.action'),
    icon: Undo2,
    isAllowed: (access) => canUpdateWorkshopOrder(access) && canManageWorkshopTasks(access),
    isEnabled: (record) => record.cancelReopenOffered === true && record.status === 'CANCELLED',
    run: pageOrLink(ENTITY_ACTION_IDS.workOrderReopenCancelled, (page) => page.requestReopenCancelled),
  }
}

/** AUT-3202: offered once work started. */
export function canAbortWorkOrder(record: WorkOrderDetailRecord): boolean {
  return isAbortOffered({ ...record, tasks: (record.tasks ?? []).map((task) => ({ status: task.status ?? 'NOT_STARTED' })) })
}

function abortAction(t: TFunction<'workshop'>): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderAbort,
    kind: 'dialog',
    label: t('statusMenu.abort.action'),
    icon: CircleStop,
    isAllowed: (access) => canUpdateWorkshopOrder(access) && canManageWorkshopTasks(access),
    isEnabled: canAbortWorkOrder,
    run: pageOrLink(ENTITY_ACTION_IDS.workOrderAbort, (page) => page.requestAbort),
  }
}

function checkoutActions(t: TFunction<'workshop'>): WorkOrderDetailActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderCheckout,
      kind: 'dialog',
      label: t('checkout.primaryAction'),
      icon: ShoppingCart,
      isAllowed: canOpenBackOfficeDetail,
      // Nothing is billed on a cancelled order; an open checkout can always be closed.
      isEnabled: (record) => record.isCheckoutOpen === true || (record.status !== 'CANCELLED' && !isWorkOrderInvoiceOpenable(record)),
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderCheckout, (page) => page.toggleCheckout),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderOpenInvoice,
      kind: 'navigate',
      label: t('checkout.openInvoice'),
      icon: Receipt,
      isAllowed: canOpenBackOfficeDetail,
      isEnabled: isWorkOrderInvoiceOpenable,
      run: (record, { navigate }) => {
        if (record.invoice?.id) navigate(`/sales/invoices/${record.invoice.id}`)
      },
    },
    {
      id: ENTITY_ACTION_IDS.workOrderCreateDraftInvoice,
      kind: 'run',
      label: t('checkoutSummary.createDraft'),
      icon: FileText,
      isAllowed: canInvoiceWorkshopOrder,
      isEnabled: canCreateWorkOrderDraftInvoice,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderCreateDraftInvoice, (page) => page.createDraftInvoice),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderSupplementaryBilling,
      kind: 'dialog',
      label: t('billingNotice.supplementary'),
      icon: FilePlus2,
      isAllowed: canInvoiceWorkshopOrder,
      isEnabled: canBillWorkOrderExtras,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderSupplementaryBilling, (page) => page.requestSupplementaryBilling),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderCloseWithoutInvoice,
      kind: 'dialog',
      label: t('orderPayers.close'),
      icon: FileCheck2,
      isAllowed: canInvoiceWorkshopOrder,
      isEnabled: canCloseWorkOrderWithoutInvoice,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderCloseWithoutInvoice, (page) => page.requestCloseWithoutInvoice),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderIssueInvoice,
      kind: 'run',
      label: t('checkoutSummary.issue'),
      icon: Receipt,
      isAllowed: canOpenBackOfficeDetail,
      // AUT-4051: an open task blocks issuing, but not regenerating or discarding the draft.
      isEnabled: (record) => record.status === 'COMPLETED' && canIssueWorkOrderInvoice(record),
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderIssueInvoice, (page) => page.issueInvoice),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderPreviewDraftInvoice,
      kind: 'dialog',
      label: t('checkoutSummary.previewDraft'),
      icon: Eye,
      isAllowed: canOpenBackOfficeDetail,
      isEnabled: canIssueWorkOrderInvoice,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderPreviewDraftInvoice, (page) => page.previewDraftInvoice),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderRegenerateDraftInvoice,
      kind: 'run',
      label: t('checkoutSummary.regenerateDraft'),
      icon: RefreshCw,
      isAllowed: canOpenBackOfficeDetail,
      isEnabled: canIssueWorkOrderInvoice,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderRegenerateDraftInvoice, (page) => page.regenerateDraftInvoice),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderDiscardDraftInvoice,
      kind: 'run',
      label: t('checkoutSummary.discardDraft'),
      icon: Trash2,
      isAllowed: canOpenBackOfficeDetail,
      isEnabled: canIssueWorkOrderInvoice,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderDiscardDraftInvoice, (page) => page.discardDraftInvoice),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderReopenTask,
      kind: 'run',
      label: t('checkoutSummary.reopenTask'),
      icon: Pencil,
      isAllowed: canManageWorkshopTasks,
      isEnabled: (record) => isOrderOpen(record) && hasTasks(record),
      children: (record) =>
        taskChildren(ENTITY_ACTION_IDS.workOrderReopenTask, record, (taskId, page) =>
          page.reopenTask?.(taskId),
        ),
      run: () => undefined,
    },
  ]
}

function taskActions(t: TFunction<'workshop'>): WorkOrderDetailActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderFinish,
      kind: 'dialog',
      label: t('orderPage.main.finish'),
      icon: CircleCheckBig,
      isAllowed: canManageWorkshopTasks,
      isEnabled: canFinishWorkOrder,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderFinish, (page) => page.finishOrder),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderAddTask,
      kind: 'dialog',
      label: t('registryActions.addTask'),
      icon: ListPlus,
      isAllowed: canManageWorkshopTasks,
      isEnabled: isOrderOpen,
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderAddTask, (page) => page.addTask),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderFitmentSearch,
      kind: 'dialog',
      label: t('taskList.fitmentSearch'),
      icon: Search,
      isAllowed: canManageWorkshopTasks,
      isEnabled: (record) => isOrderOpen(record) && hasTasks(record),
      children: (record) =>
        taskChildren(ENTITY_ACTION_IDS.workOrderFitmentSearch, record, (taskId, page) =>
          page.openFitmentSearch?.(taskId),
        ),
      run: () => undefined,
    },
    {
      id: ENTITY_ACTION_IDS.workOrderAddPackage,
      kind: 'dialog',
      label: t('taskPackage.add'),
      icon: PackagePlus,
      isAllowed: canOpenBackOfficeDetail,
      isEnabled: (record) => isOrderOpen(record) && hasTasks(record),
      children: (record) =>
        taskChildren(ENTITY_ACTION_IDS.workOrderAddPackage, record, (taskId, page) =>
          page.openPackagePicker?.(taskId),
        ),
      run: () => undefined,
    },
    {
      id: ENTITY_ACTION_IDS.workOrderAddDeduction,
      kind: 'dialog',
      label: t('deduction.add'),
      icon: MinusCircle,
      isAllowed: canOpenBackOfficeDetail,
      isEnabled: (record) => isOrderOpen(record) && hasTasks(record),
      children: (record) =>
        taskChildren(ENTITY_ACTION_IDS.workOrderAddDeduction, record, (taskId, page) =>
          page.openDeductionDialog?.(taskId),
        ),
      run: () => undefined,
    },
    {
      // Opens the delete confirmation of the page (DeleteTaskDialog), from the page and from the palette.
      id: ENTITY_ACTION_IDS.workOrderDeleteTask,
      kind: 'dialog',
      label: t('taskList.deleteTask'),
      icon: Trash2,
      isAllowed: canManageWorkshopTasks,
      isEnabled: (record) => canDeleteWorkOrderTasks(record) && hasTasks(record),
      children: (record) =>
        taskChildren(ENTITY_ACTION_IDS.workOrderDeleteTask, record, (taskId, page) =>
          page.requestDeleteTask?.(taskId),
        ),
      run: () => undefined,
    },
  ]
}


/** "Add campaign task": one child per open campaign/recall; from the palette it opens the order page with the child id. */
export function createWorkOrderAddNoticeTaskAction(
  t: TFunction<'workshop'>,
): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderAddNoticeTask,
    kind: 'dialog',
    label: t('vehicleNotices.addTask'),
    icon: ListPlus,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (record) => isOrderOpen(record) && (record.noticeTargets?.length ?? 0) > 0,
    children: (record) =>
      (record.noticeTargets ?? []).map((target) => {
        const id = `${ENTITY_ACTION_IDS.workOrderAddNoticeTask}.${sanitizeActionIdSegment(target.id)}`
        return {
          id,
          label: target.label,
          run: (row, context) => {
            if (context.page?.addNoticeTask) context.page.addNoticeTask(target.id)
            else openOnPage(context, workOrderDetailPath(row.id), id)
          },
        }
      }),
    run: () => undefined,
  }
}

export function createWorkOrderCreateWarrantyClaimAction(
  t: TFunction<'workshop'>,
): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderCreateWarrantyClaim,
    kind: 'run',
    label: t('registryActions.createWarrantyClaim'),
    icon: ShieldCheck,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: () => true,
    run: pageOrLink(
      ENTITY_ACTION_IDS.workOrderCreateWarrantyClaim,
      (page) => page.createWarrantyClaim,
      workOrderWarrantyClaimsPath,
    ),
  }
}

export function createWorkOrderAskWarrantyApprovalAction(
  t: TFunction<'workshop'>,
): WorkOrderDetailActionDefinition {
  return {
    id: ENTITY_ACTION_IDS.workOrderAskWarrantyApproval,
    kind: 'run',
    label: t('registryActions.askWarrantyApproval'),
    icon: ShieldQuestion,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (order) => order.status !== 'INVOICED' && order.status !== 'CANCELLED',
    run: pageOrLink(
      ENTITY_ACTION_IDS.workOrderAskWarrantyApproval,
      (page) => page.askWarrantyApproval,
      workOrderWarrantyClaimsPath,
    ),
  }
}

/** Record actions of the work order page (checkout, invoice, tasks) and of its warranty tab. */
export function createWorkOrderDetailActions(
  t: TFunction<'workshop'>,
): WorkOrderDetailActionDefinition[] {
  return [
    ...checkoutActions(t),
    ...taskActions(t),
    cancelAction(t),
    intakeUndoAction(t),
    reopenCancelledAction(t),
    abortAction(t),
    createWorkOrderAddNoticeTaskAction(t),
    createWorkOrderCreateWarrantyClaimAction(t),
    createWorkOrderAskWarrantyApprovalAction(t),
  ]
}
