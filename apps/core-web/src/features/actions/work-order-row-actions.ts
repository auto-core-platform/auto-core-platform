import { askForRepairOrderWaiver } from '@/features/workshop/repair-order/ask-repair-order-waiver'
import type { SafetyDefectAnswer } from '@/features/workshop/safety-defect/safety-answer'
import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Calendar, CheckSquare, ExternalLink, FileDown, LogIn, Ruler, User } from 'lucide-react'

import {
  downloadWorkshopPdf,
  type useGenerateWorkshopPdf,
} from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { triggerBlobDownload } from '@/lib/download'
import { toast } from 'sonner'
import { estimateNotApprovedNumber } from '@/features/workshop/estimate-not-approved'
import { extraWorkConflictOf, requestExtraWork } from '@/features/workshop/extra-work'
import { askEndRunningLabor, runningLaborMechanic } from '@/features/workshop/labor-running'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { getErrorCode, getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { askBoardHandover } from './board-handover-prompt'
import {
  BOARD_HANDOVER_CONFIRMATION_CODE,
  type BoardHandoverMode,
} from '@/pages/workshop/workshop-board-handover'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE, i18n } from '@/lib/i18n'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import {
  canEditWorkshopOrderTimes,
  canRescheduleWorkshopOrder,
  shiftScheduleToLocalDate,
  workshopScheduleDateOptions,
} from '@/pages/workshop/workshop-schedule-date'
import {
  canAssignWorkshopOrderMechanic,
  canCheckInWorkshopOrder,
  canGenerateWorkshopJobCardPdf,
  canManageWorkshopTasks,
  canOpenWorkshopOrder,
  canRecordTyreMeasurement,
  isWorkshopAcceptOpenStatus,
  isWorkshopCheckInOpenStatus,
  canAcceptWorkshopOrder,
  isWorkshopOrderLockedStatus,
  isWorkshopTechAssignableStatus,
} from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'

export type WorkshopMechanicOption = {
  id: string
  name: string
}

export type WorkshopWaitingState = 'WAITING_PARTS' | 'WAITING_CUSTOMER'

export type WorkshopOrderListRow = {
  id: string
  orderNo: string
  customer: string
  vehicle: string
  plate?: string | null
  /** AUT-4041 */
  keyTag?: string | null
  openedAt: string
  total?: number | null
  status: WorkshopOrder['status']
  estimateState?: WorkshopOrder['estimateState']
  pickupPromisedAt?: string | null
  /** What the order hangs on and since when (AUT-4022). */
  blocker?: WorkshopOrder['blocker']
  /** AUT-4582: a manufacturer approval of the order is past its last valid day. */
  warrantyApprovalExpired?: boolean
  /** AUT-3197: open safety defects of the order. */
  safetyDefectCount?: number
  /** Task states that block the order: shown next to the order status (AUT-2034). */
  waitingStates?: WorkshopWaitingState[]
  mechanicId?: string | null
  /** AUT-4906: who looks after the customer; the name comes with the order. */
  serviceAdvisorId?: string | null
  serviceAdvisorName?: string | null
  serviceAdvisorActive?: boolean | null
  bayId?: string | null
  scheduledStartAt?: string | null
  scheduledEndAt?: string | null
  tasks?: WorkshopTask[]
}

export const WORKSHOP_TASK_STATUSES: WorkshopTaskStatus[] = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'WAITING_PARTS',
  'WAITING_CUSTOMER',
  'PAUSED',
  'DONE',
]

export type WorkshopOrderRescheduleRequest = {
  orderId: string
  bayId: string
  startIso: string
  endIso: string
  /** Target day for a move. */
  date?: string
  /** Keeps the start and lengthens the end instead of moving the day. */
  extendMinutes?: number
}

export type WorkshopOrderRowActionContext = {
  navigate: NavigateFunction
  generatePdf: ReturnType<typeof useGenerateWorkshopPdf>
  t: TFunction<'workshop'>
  mechanics?: WorkshopMechanicOption[]
  assignMechanic?: (
    orderId: string,
    mechanicId: string | null,
    currentMechanicId: string | null,
    /** The order's appointment decides whether an absent mechanic is still a problem. */
    order?: Pick<WorkshopOrderListRow, 'scheduledStartAt'>,
  ) => void | Promise<void>
  updateTaskStatus?: (
    orderId: string,
    taskId: string,
    status: WorkshopTaskStatus,
    previousStatus?: WorkshopTaskStatus,
  ) => void | Promise<void>
  reschedule?: (request: WorkshopOrderRescheduleRequest) => void | Promise<void>
  undoNotes?: (orderId: string) => void | Promise<void>
  onPdfPendingChange?: (pending: boolean) => void
  /** The order's loaner booking can be cancelled from Cmd+K (same mutation as the loaner page). */
  cancelLoanerBooking?: (bookingId: string) => void | Promise<void>
  /** Marks the order's reserved loaner as no-show (same mutation as the loaner page). */
  markLoanerNoShow?: (bookingId: string) => void | Promise<void>
  /** AUT-3996: marks loaner damages repaired, from the order page and Cmd+K. */
  repairLoanerDamages?: (vehicleId: string, damageIds: string[], release: boolean) => void | Promise<void>
}

function workshopOrderDetailPath(orderId: string) {
  return APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
}

function workshopOrderCheckInPath(orderId: string) {
  return APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', orderId)
}

export function sanitizeActionIdSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '')
  return cleaned.length > 0 ? cleaned : 'item'
}

export interface AssignMechanicNames {
  /** Display name of the mechanic the order moves to; null when the order becomes unassigned. */
  to: string | null
  /** Warning for a mechanic who is on leave or not clocked in today; shown instead of the plain success toast. */
  absentHint?: string | null
  /** Replaces the plain success toast, e.g. with one that offers undo (planner card menu, AUT-4124). */
  announce?: () => void
}

type AssignMechanicPayload = {
  orderId: string
  mechanicId: string | null
  /** Mechanic the user saw on the order (AUT-3747); omitted when unknown. */
  expectedMechanicId?: string | null
  handover?: BoardHandoverMode
}

/** A permission or stale-assignment answer names its reason; any other failure keeps the generic text. */
function getAssignFailedMessage(error: unknown, fallback: string): string {
  return getErrorCode(error)?.startsWith('WORKSHOP_BOARD_ASSIGNMENT_')
    ? getErrorMessage(error, fallback)
    : getPermissionAwareErrorMessage(error, fallback)
}

export async function runAssignWorkshopOrderMechanic(
  orderId: string,
  mechanicId: string | null,
  currentMechanicId: string | null | undefined,
  mutateAssign: (payload: AssignMechanicPayload) => Promise<unknown>,
  t: TFunction<'workshop'>,
  names: AssignMechanicNames = { to: null },
) {
  if (mechanicId === (currentMechanicId ?? null)) return
  const payload = {
    orderId,
    mechanicId,
    ...(currentMechanicId !== undefined && { expectedMechanicId: currentMechanicId }),
  }
  try {
    try {
      await mutateAssign(payload)
    } catch (error: unknown) {
      // Started work or open labor time: ask like the board does, then retry with the choice.
      if (getErrorCode(error) !== BOARD_HANDOVER_CONFIRMATION_CODE) throw error
      const handover = await askBoardHandover({
        fromName: null,
        toName: names.to ?? t('board.unassigned'),
        taskTitles: [],
      })
      if (!handover) return
      await mutateAssign({ ...payload, handover })
    }
    if (mechanicId && names.absentHint) {
      toast.warning(names.absentHint)
      return
    }
    if (names.announce) {
      names.announce()
      return
    }
    toast.success(
      mechanicId
        ? t('orderDetail.toast.technicianAssigned')
        : t('orderDetail.toast.technicianUnassigned'),
    )
  } catch (error: unknown) {
    toast.error(getAssignFailedMessage(error, t('orderDetail.toast.technicianAssignFailed')))
  }
}

export async function runRescheduleWorkshopOrder(
  request: WorkshopOrderRescheduleRequest,
  mutateOrder: (payload: {
    id: string
    bayId: string
    scheduledStartAt: string
    scheduledEndAt: string
  }) => Promise<unknown>,
  t: TFunction<'workshop'>,
) {
  const next = request.extendMinutes
    ? {
        scheduledStartAt: request.startIso,
        scheduledEndAt: new Date(
          new Date(request.endIso).getTime() + request.extendMinutes * 60_000,
        ).toISOString(),
      }
    : shiftScheduleToLocalDate(
        request.startIso,
        request.endIso,
        request.date ?? '',
        DEFAULT_TIME_ZONE,
      )
  if (!next) return
  try {
    await mutateOrder({ id: request.orderId, bayId: request.bayId, ...next })
  } catch (error: unknown) {
    toast.error(getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')))
    throw error
  }
}

/** A refused start for want of a repair order asks for the reason (AUT-4909); anything else is only reported. */
function reportTaskStatusFailure(error: unknown, orderId: string, t: TFunction<'workshop'>, resume: () => void): void {
  if (askForRepairOrderWaiver(error, orderId, resume)) return
  toast.error(getErrorMessage(error, t('orderDetail.toast.taskStatusUpdateFailed')))
}

export async function runUpdateWorkshopOrderTaskStatus(
  orderId: string,
  taskId: string,
  status: WorkshopTaskStatus,
  mutateTask: (payload: {
    orderId: string
    taskId: string
    status: WorkshopTaskStatus
    estimateOverrideReason?: string
    notifyCustomer?: true
    endOpenLabor?: true
    safetyDefectAnswer?: SafetyDefectAnswer
  }) => Promise<unknown>,
  t: TFunction<'workshop'>,
  previousStatus?: WorkshopTaskStatus,
  estimateGate?: {
    reason?: string
    /** Called instead of the error toast while the estimate was not approved (AUT-2023). */
    onNotApproved: (estimateNumber: string) => void
    /** A fee line of a preparation order has no cost yet (AUT-4682); `resume` repeats the change. */
    onFeeCostMissing?: (resume: () => void) => void
  },
  /** True only when the advisor explicitly chose the ready email of the completion (AUT-2624). */
  notifyCustomer?: true,
  /** AUT-3185: the office confirmed ending the time a mechanic still has running on the task. */
  endOpenLabor?: true,
  /** AUT-3197: the answer to "Kunde informiert?" from the finish dialog. */
  safetyDefectAnswer?: SafetyDefectAnswer,
) {
  try {
    await mutateTask({ orderId, taskId, status, estimateOverrideReason: estimateGate?.reason, notifyCustomer, endOpenLabor, safetyDefectAnswer })
    if (previousStatus && previousStatus !== status) {
      toastSuccessWithUndo(
        t('orderDetail.toast.taskStatusUpdated'),
        t('orderDetail.undoNotes.action'),
        () => {
          void mutateTask({ orderId, taskId, status: previousStatus })
            .then(() => {
              toast.success(t('orderDetail.toast.taskStatusUndone'))
            })
            .catch((error: unknown) => {
              toast.error(
                getPermissionAwareErrorMessage(error, t('orderDetail.toast.taskStatusUpdateFailed')),
              )
            })
        },
      )
    } else {
      toast.success(t('orderDetail.toast.taskStatusUpdated'))
    }
    return true
  } catch (error: unknown) {
    const extraWork = extraWorkConflictOf(error)
    if (extraWork) {
      void requestExtraWork({
        orderId,
        conflict: extraWork,
        resume: () =>
          void runUpdateWorkshopOrderTaskStatus(orderId, taskId, status, mutateTask, t, previousStatus, estimateGate, notifyCustomer, endOpenLabor, safetyDefectAnswer),
      })
      return false
    }
    const estimateNumber = estimateNotApprovedNumber(error)
    if (estimateGate && estimateNumber !== null) {
      estimateGate.onNotApproved(estimateNumber)
      return false
    }
    if (estimateGate?.onFeeCostMissing && getErrorCode(error) === 'WORKSHOP_STOCK_PREP_FEE_COST_MISSING') {
      estimateGate.onFeeCostMissing(() =>
        void runUpdateWorkshopOrderTaskStatus(orderId, taskId, status, mutateTask, t, previousStatus, estimateGate, notifyCustomer, endOpenLabor, safetyDefectAnswer),
      )
      return false
    }
    const runningMechanic = runningLaborMechanic(error)
    if (runningMechanic !== null) {
      askEndRunningLabor({
        mechanicName: runningMechanic,
        t,
        onConfirm: () =>
          void runUpdateWorkshopOrderTaskStatus(orderId, taskId, status, mutateTask, t, previousStatus, estimateGate, notifyCustomer, true, safetyDefectAnswer),
      })
      return false
    }
    reportTaskStatusFailure(error, orderId, t, () =>
      void runUpdateWorkshopOrderTaskStatus(orderId, taskId, status, mutateTask, t, previousStatus, estimateGate, notifyCustomer, endOpenLabor, safetyDefectAnswer),
    )
    return false
  }
}

function buildAssignMechanicChildren(
  row: WorkshopOrderListRow,
  context: WorkshopOrderRowActionContext,
  t: TFunction<'workshop'>,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  const mechanics = context.mechanics ?? []
  if (!context.assignMechanic || mechanics.length === 0) return []

  const items: EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] = [
    ...mechanics.map((mechanic) => ({
      id: `${ENTITY_ACTION_IDS.workOrderAssignMechanic}.${sanitizeActionIdSegment(mechanic.id)}`,
      label: mechanic.name,
      icon: User,
      isEnabled: (record: WorkshopOrderListRow) =>
        isWorkshopTechAssignableStatus(record.status) && record.mechanicId !== mechanic.id,
      run: async (record: WorkshopOrderListRow, ctx: WorkshopOrderRowActionContext) => {
        await ctx.assignMechanic?.(record.id, mechanic.id, record.mechanicId ?? null, record)
      },
    })),
  ]

  if (row.mechanicId) {
    items.push({
      id: `${ENTITY_ACTION_IDS.workOrderAssignMechanic}.unassigned`,
      label: t('orderHeader.unassigned'),
      icon: User,
      isEnabled: (record: WorkshopOrderListRow) =>
        isWorkshopTechAssignableStatus(record.status) && Boolean(record.mechanicId),
      run: async (record: WorkshopOrderListRow, ctx: WorkshopOrderRowActionContext) => {
        await ctx.assignMechanic?.(record.id, null, record.mechanicId ?? null)
      },
    })
  }

  return items
}

function buildTaskStateLeafItems(
  task: WorkshopTask,
  taskSegment: string,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  const baseId = `${ENTITY_ACTION_IDS.workOrderTaskState}.${taskSegment}`

  return WORKSHOP_TASK_STATUSES.map((status) => ({
    id: `${baseId}.${status}`,
    label: i18n.t(`status.${status}`, { ns: 'enums' }),
    icon: CheckSquare,
    isEnabled: (record: WorkshopOrderListRow) =>
      !isWorkshopOrderLockedStatus(record.status) && task.status !== status,
    run: async (record: WorkshopOrderListRow, ctx: WorkshopOrderRowActionContext) => {
      await ctx.updateTaskStatus?.(record.id, task.id, status, task.status)
    },
  }))
}

function buildTaskStateChildren(
  row: WorkshopOrderListRow,
  context: WorkshopOrderRowActionContext,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  const tasks = row.tasks ?? []
  if (!context.updateTaskStatus || tasks.length === 0) return []

  return tasks.map((task) => {
    const taskSegment = sanitizeActionIdSegment(task.id)
    return {
      id: `${ENTITY_ACTION_IDS.workOrderTaskState}.${taskSegment}`,
      label: task.title,
      icon: CheckSquare,
      isEnabled: (record) => !isWorkshopOrderLockedStatus(record.status),
      children: buildTaskStateLeafItems(task, taskSegment),
    }
  })
}

const inFlightJobCardPdfOrderIds = new Set<string>()

export async function runGenerateWorkshopJobCardPdf(
  row: Pick<WorkshopOrderListRow, 'id' | 'orderNo'>,
  {
    generatePdf,
    t: translate,
    onPdfPendingChange,
  }: Pick<WorkshopOrderRowActionContext, 'generatePdf' | 't' | 'onPdfPendingChange'>,
) {
  if (generatePdf.isPending || inFlightJobCardPdfOrderIds.has(row.id)) return
  let toastId: string | number | undefined
  try {
    inFlightJobCardPdfOrderIds.add(row.id)
    onPdfPendingChange?.(true)
    toastId = toast.loading(translate('orderDetail.toast.jobCardPdfGenerating'))
    const res = await generatePdf.mutateAsync(row.id)
    const blob = res.enqueued
      ? await downloadWorkshopPdf(row.id, { poll: true })
      : await downloadWorkshopPdf(row.id)
    const fileName = translate('orderDetail.toast.jobCardFileName', { orderNo: row.orderNo })
      .replace(/[^a-z0-9]/gi, '_')
      .toLowerCase()
    triggerBlobDownload(blob, `${fileName}.pdf`)
    toast.success(translate('orderDetail.toast.jobCardPdfDownloaded'), { id: toastId })
  } catch (error: unknown) {
    toast.error(
      getErrorMessage(error, translate('orderDetail.toast.jobCardPdfFailed')),
      toastId !== undefined ? { id: toastId } : undefined,
    )
  } finally {
    inFlightJobCardPdfOrderIds.delete(row.id)
    onPdfPendingChange?.(false)
  }
}

export function createWorkshopOrderJobCardPdfAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkshopOrderListRow, WorkshopOrderRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderJobCardPdf,
    kind: 'run',
    label: t('orders.list.actions.jobCardPdf'),
    icon: FileDown,
    isAllowed: canGenerateWorkshopJobCardPdf,
    isEnabled: () => true,
    run: runGenerateWorkshopJobCardPdf,
  }
}

export function createWorkshopOrderTyreMeasurementAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<Pick<WorkshopOrderListRow, 'id'>, WorkshopOrderRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderRecordTyreMeasurement,
    kind: 'navigate',
    label: t('tyreReport.record'),
    icon: Ruler,
    isAllowed: canRecordTyreMeasurement,
    isEnabled: () => true,
    run: (row, { navigate }) => {
      navigate(`${workshopOrderDetailPath(row.id)}?action=recordTyreMeasurement`)
    },
  }
}

/** Same steps as the planner menu; "+1 Tag" only for running orders (AUT-2410). */
function extendSteps(status: string): readonly { key: 'plus30' | 'plus60' | 'plusDay'; minutes: number }[] {
  const steps = [
    { key: 'plus30', minutes: 30 },
    { key: 'plus60', minutes: 60 },
  ] as const
  return status === 'IN_PROGRESS' ? [...steps, { key: 'plusDay', minutes: 24 * 60 }] : steps
}

const EDIT_TIMES_ACTION_ID = `${ENTITY_ACTION_IDS.workOrderReschedule}.editTimes`

/** Planned and running orders: change the times on the order page or lengthen the end (start stays). */
function buildExtendChildren(
  row: WorkshopOrderListRow,
  context: WorkshopOrderRowActionContext,
  t: TFunction<'workshop'>,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  if (!context.reschedule || !canEditWorkshopOrderTimes(row)) return []
  return [
    {
      id: EDIT_TIMES_ACTION_ID,
      label: t('orderHeader.times.edit'),
      run: (record, ctx) =>
        ctx.navigate(`${workshopOrderDetailPath(record.id)}?action=${EDIT_TIMES_ACTION_ID}`),
    },
    ...extendSteps(row.status).map(({ key, minutes }) => ({
      id: `${ENTITY_ACTION_IDS.workOrderReschedule}.${key}`,
      label: t(`planner.extend.${key}`),
      run: (record: WorkshopOrderListRow, ctx: WorkshopOrderRowActionContext) =>
        ctx.reschedule?.({
          orderId: record.id,
          bayId: record.bayId ?? '',
          startIso: record.scheduledStartAt ?? '',
          endIso: record.scheduledEndAt ?? '',
          extendMinutes: minutes,
        }),
    })),
  ]
}

/** Any date: the move dialog of the order page. */
function buildMoveChildren(
  row: WorkshopOrderListRow,
  context: WorkshopOrderRowActionContext,
  t: TFunction<'workshop'>,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  if (!context.reschedule || !canRescheduleWorkshopOrder(row)) return []
  const id = `${ENTITY_ACTION_IDS.workOrderReschedule}.move`
  return [
    {
      id,
      label: t('moveAppointment.title'),
      icon: Calendar,
      run: (record, ctx) => ctx.navigate(`${workshopOrderDetailPath(record.id)}?action=${id}`),
    },
  ]
}

function buildRescheduleChildren(
  row: WorkshopOrderListRow,
  context: WorkshopOrderRowActionContext,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  if (!context.reschedule || !canRescheduleWorkshopOrder(row)) return []
  const startIso = row.scheduledStartAt
  const endIso = row.scheduledEndAt
  const bayId = row.bayId
  if (!startIso || !endIso || !bayId) return []

  const currentDate = formatLocalDateInZone(new Date(startIso), DEFAULT_TIME_ZONE)
  return workshopScheduleDateOptions(new Date(), DEFAULT_TIME_ZONE, currentDate)
    .filter((option) => option.value !== currentDate)
    .map((option) => ({
      id: `${ENTITY_ACTION_IDS.workOrderReschedule}.${sanitizeActionIdSegment(option.value)}`,
      label: option.label,
      icon: Calendar,
      run: async (record: WorkshopOrderListRow, ctx: WorkshopOrderRowActionContext) => {
        if (!record.bayId || !record.scheduledStartAt || !record.scheduledEndAt) return
        await ctx.reschedule?.({
          orderId: record.id,
          bayId: record.bayId,
          startIso: record.scheduledStartAt,
          endIso: record.scheduledEndAt,
          date: option.value,
        })
      },
    }))
}

function workshopOrderRescheduleAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkshopOrderListRow, WorkshopOrderRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderReschedule,
    kind: 'run',
    label: t('orders.list.actions.reschedule'),
    icon: Calendar,
    isAllowed: () => true,
    isEnabled: canEditWorkshopOrderTimes,
    children: (row, context) => [
      ...buildMoveChildren(row, context, t),
      ...buildExtendChildren(row, context, t),
      ...buildRescheduleChildren(row, context),
    ],
    run: () => {},
  }
}

export function createWorkshopOrderRowActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderOpen,
      kind: 'navigate',
      label: t('orders.list.actions.open'),
      icon: ExternalLink,
      shortcutKey: 'o',
      isAllowed: canOpenWorkshopOrder,
      isEnabled: () => true,
      run: (row, { navigate }) => {
        navigate(workshopOrderDetailPath(row.id))
      },
    },
    {
      id: ENTITY_ACTION_IDS.workOrderCheckIn,
      kind: 'navigate',
      label: t('orders.list.actions.checkIn'),
      icon: LogIn,
      isAllowed: canCheckInWorkshopOrder,
      isEnabled: (row) => isWorkshopCheckInOpenStatus(row.status),
      run: (row, { navigate }) => {
        navigate(workshopOrderCheckInPath(row.id))
      },
    },
    {
      id: ENTITY_ACTION_IDS.workOrderAccept,
      kind: 'navigate',
      label: t('orders.list.actions.accept'),
      icon: LogIn,
      isAllowed: canAcceptWorkshopOrder,
      isEnabled: (row) => isWorkshopAcceptOpenStatus(row.status),
      run: (row, { navigate }) => {
        navigate(`${workshopOrderDetailPath(row.id)}?action=${ENTITY_ACTION_IDS.workOrderAccept}`)
      },
    },
    createWorkshopOrderJobCardPdfAction(t),
    createWorkshopOrderTyreMeasurementAction(t),
    {
      id: ENTITY_ACTION_IDS.workOrderAssignMechanic,
      kind: 'run',
      label: t('orders.list.actions.assignMechanic'),
      icon: User,
      isAllowed: canAssignWorkshopOrderMechanic,
      isEnabled: (row) => isWorkshopTechAssignableStatus(row.status),
      children: (row, context) => buildAssignMechanicChildren(row, context, t),
      run: () => {},
    },
    {
      id: ENTITY_ACTION_IDS.workOrderTaskState,
      kind: 'run',
      label: t('orders.list.actions.taskState'),
      icon: CheckSquare,
      isAllowed: canManageWorkshopTasks,
      isEnabled: (row) => !isWorkshopOrderLockedStatus(row.status) && (row.tasks?.length ?? 0) > 0,
      children: (row, context) => buildTaskStateChildren(row, context),
      run: () => {},
    },
    workshopOrderRescheduleAction(t),
  ]
}
