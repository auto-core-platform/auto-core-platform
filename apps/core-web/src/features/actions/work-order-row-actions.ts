import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Calendar, CheckSquare, Clock, ExternalLink, FileDown, LogIn, Ruler, User } from 'lucide-react'

import {
  downloadWorkshopPdf,
  type useGenerateWorkshopPdf,
} from '@/api/workshop'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { triggerBlobDownload } from '@/lib/download'
import { toast } from 'sonner'
import type { WorkshopOrder, WorkshopTask, WorkshopTaskStatus } from '@/api/types'
import { getErrorMessage, getPermissionAwareErrorMessage } from '@/lib/error-utils'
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
  isWorkshopCheckInOpenStatus,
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

export type WorkshopOrderListRow = {
  id: string
  orderNo: string
  customer: string
  vehicle: string
  openedAt: string
  status: WorkshopOrder['status']
  mechanicId?: string | null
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
  date: string
}

export type WorkshopOrderExtendRequest = {
  orderId: string
  bayId: string
  startIso: string
  endIso: string
  minutes: number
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
  ) => void | Promise<void>
  updateTaskStatus?: (
    orderId: string,
    taskId: string,
    status: WorkshopTaskStatus,
    previousStatus?: WorkshopTaskStatus,
  ) => void | Promise<void>
  reschedule?: (request: WorkshopOrderRescheduleRequest) => void | Promise<void>
  extend?: (request: WorkshopOrderExtendRequest) => void | Promise<void>
  undoNotes?: (orderId: string) => void | Promise<void>
  onPdfPendingChange?: (pending: boolean) => void
  /** The order's loaner booking can be cancelled from Cmd+K (same mutation as the loaner page). */
  cancelLoanerBooking?: (bookingId: string) => void | Promise<void>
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

export async function runAssignWorkshopOrderMechanic(
  orderId: string,
  mechanicId: string | null,
  currentMechanicId: string | null | undefined,
  mutateAssign: (payload: { orderId: string; mechanicId: string | null }) => Promise<unknown>,
  t: TFunction<'workshop'>,
) {
  if (mechanicId === (currentMechanicId ?? null)) return
  try {
    await mutateAssign({ orderId, mechanicId })
    toast.success(
      mechanicId
        ? t('orderDetail.toast.technicianAssigned')
        : t('orderDetail.toast.technicianUnassigned'),
    )
  } catch (error: unknown) {
    toast.error(getPermissionAwareErrorMessage(error, t('orderDetail.toast.technicianAssignFailed')))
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
  const next = shiftScheduleToLocalDate(
    request.startIso,
    request.endIso,
    request.date,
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

/** Keeps the start and pushes the end later; the server checks following bookings. */
export async function runExtendWorkshopOrder(
  request: WorkshopOrderExtendRequest,
  mutateOrder: (payload: {
    id: string
    bayId: string
    scheduledStartAt: string
    scheduledEndAt: string
  }) => Promise<unknown>,
  t: TFunction<'workshop'>,
) {
  try {
    await mutateOrder({
      id: request.orderId,
      bayId: request.bayId,
      scheduledStartAt: request.startIso,
      scheduledEndAt: new Date(new Date(request.endIso).getTime() + request.minutes * 60_000).toISOString(),
    })
  } catch (error: unknown) {
    toast.error(getPermissionAwareErrorMessage(error, t('planner.page.rescheduleFailed')))
    throw error
  }
}

export async function runUpdateWorkshopOrderTaskStatus(
  orderId: string,
  taskId: string,
  status: WorkshopTaskStatus,
  mutateTask: (payload: {
    orderId: string
    taskId: string
    status: WorkshopTaskStatus
  }) => Promise<unknown>,
  t: TFunction<'workshop'>,
  previousStatus?: WorkshopTaskStatus,
) {
  try {
    await mutateTask({ orderId, taskId, status })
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
    toast.error(getErrorMessage(error, t('orderDetail.toast.taskStatusUpdateFailed')))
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
        await ctx.assignMechanic?.(record.id, mechanic.id, record.mechanicId ?? null)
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
    const fileName = `job-card-${row.orderNo}`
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
    isEnabled: (row) => canRescheduleWorkshopOrder(row),
    children: (row, context) => buildRescheduleChildren(row, context),
    run: () => {},
  }
}

const EXTEND_STEPS = [
  { key: 'plus30', minutes: 30 },
  { key: 'plus60', minutes: 60 },
] as const

function buildExtendChildren(
  row: WorkshopOrderListRow,
  context: WorkshopOrderRowActionContext,
  t: TFunction<'workshop'>,
): EntityActionChild<WorkshopOrderListRow, WorkshopOrderRowActionContext>[] {
  if (!context.extend || !canEditWorkshopOrderTimes(row)) return []
  return EXTEND_STEPS.map(({ key, minutes }) => ({
    id: `${ENTITY_ACTION_IDS.workOrderExtend}.${key}`,
    label: t(`planner.extend.${key}`),
    icon: Clock,
    run: async (record: WorkshopOrderListRow, ctx: WorkshopOrderRowActionContext) => {
      if (!record.bayId || !record.scheduledStartAt || !record.scheduledEndAt) return
      await ctx.extend?.({
        orderId: record.id,
        bayId: record.bayId,
        startIso: record.scheduledStartAt,
        endIso: record.scheduledEndAt,
        minutes,
      })
    },
  }))
}

function workshopOrderExtendAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkshopOrderListRow, WorkshopOrderRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderExtend,
    kind: 'run',
    label: t('orders.list.actions.extend'),
    icon: Clock,
    isAllowed: () => true,
    isEnabled: (row) => canEditWorkshopOrderTimes(row),
    children: (row, context) => buildExtendChildren(row, context, t),
    run: () => {},
  }
}

function workshopOrderEditTimesAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkshopOrderListRow, WorkshopOrderRowActionContext> {
  return {
    id: ENTITY_ACTION_IDS.workOrderEditTimes,
    kind: 'navigate',
    label: t('orderHeader.times.edit'),
    icon: Clock,
    isAllowed: () => true,
    isEnabled: (row) => canEditWorkshopOrderTimes(row),
    run: (row, { navigate }) => {
      navigate(`${workshopOrderDetailPath(row.id)}?action=${ENTITY_ACTION_IDS.workOrderEditTimes}`)
    },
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
    workshopOrderExtendAction(t),
    workshopOrderEditTimesAction(t),
  ]
}
