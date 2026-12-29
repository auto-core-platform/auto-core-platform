import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import {
  AlertTriangle,
  ClipboardCheck,
  CalendarPlus,
  Download,
  Eye,
  PlayCircle,
  Plus,
  Send,
  Undo2,
} from 'lucide-react'

import type {
  WorkshopEstimate,
  WorkshopEstimateOverrunWarning,
  WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import { changedSentVersion } from '@/features/workshop/sent-estimate-change'
import { isWorkshopEstimateOrderOpen } from '@/features/workshop/workshop-estimate-permissions'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { canOpenEstimate } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { buildPlannerCreateHref } from '@/features/workshop/planner/free-slots'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderEstimateActionRecord = {
  orderId: string
  orderStatus: string
  isLocked: boolean
  estimate: WorkshopEstimate | null
  waitingCustomerTaskCount: number
  /** The order's vehicle; "Termin planen" opens the planner for this order and vehicle. */
  vehicleId?: string | null
  /** The open draft has no work or part line yet; sending would fail with ESTIMATE_NO_LINES (AUT-1932). */
  draftHasNoLines?: boolean
}

export type WorkOrderEstimatePageHandlers = {
  resumeWaitingTasks?: () => void
  createEstimate?: () => void
  reviseEstimate?: () => void
  notifyEstimateOverrun?: () => void
  reviseAndSendEstimate?: () => void
  sendEstimate?: () => void
  recordEstimateDecision?: () => void
  changeEstimateDecision?: () => void
  previewEstimate?: () => void
  downloadEstimatePdf?: () => void
}

export type WorkOrderEstimateActionContext = {
  navigate: NavigateFunction
  page?: WorkOrderEstimatePageHandlers
}

export type WorkOrderEstimateActionDefinition = EntityActionDefinition<
  WorkOrderEstimateActionRecord,
  WorkOrderEstimateActionContext
>

export function latestEstimateVersion(
  estimate: WorkshopEstimate | null,
): WorkshopEstimateVersionSummary | null {
  const versions = estimate?.versions ?? []
  return versions.length > 0 ? versions[versions.length - 1] : null
}

export function latestDownloadableEstimateVersion(
  estimate: WorkshopEstimate | null,
): WorkshopEstimateVersionSummary | null {
  const versions = estimate?.versions ?? []
  for (let i = versions.length - 1; i >= 0; i -= 1) {
    if (versions[i].status !== 'DRAFT') {
      return versions[i]
    }
  }
  return null
}

function canEditEstimate(record: WorkOrderEstimateActionRecord): boolean {
  return !record.isLocked && isWorkshopEstimateOrderOpen(record.orderStatus)
}

function isEstimateSendEnabled(estimate: WorkshopEstimate | null): boolean {
  return (
    (estimate?.send_enabled ?? false) &&
    (estimate?.customer_send_blockers?.length ?? 0) === 0
  )
}

function hasOverrunBanner(overrun: WorkshopEstimateOverrunWarning | null): boolean {
  return overrun !== null && (overrun.total_over_threshold || overrun.new_work_lines)
}

/**
 * The open version that already covers the current order total: the newest version is sent, awaits the customer's
 * answer, and carries the amount of the overrun. Then no further revision or customer notice is offered (AUT-1923).
 */
export function pendingVersionCoveringOverrun(
  estimate: WorkshopEstimate | null,
): WorkshopEstimateVersionSummary | null {
  const overrun = estimate?.overrun_warning ?? null
  const latest = latestEstimateVersion(estimate)
  if (!overrun || latest?.status !== 'SENT' || latest.total_gross === null) return null
  return Number(latest.total_gross) === Number(overrun.current_total_gross) ? latest : null
}

/** An overrun not yet covered by a sent version, or a sent version the order no longer matches (AUT-3878). */
function needsRevisedSend(estimate: WorkshopEstimate | null): boolean {
  if (changedSentVersion(estimate)) return true
  return hasOverrunBanner(estimate?.overrun_warning ?? null) && pendingVersionCoveringOverrun(estimate) === null
}

function canReviseEstimate(record: WorkOrderEstimateActionRecord): boolean {
  const latest = latestEstimateVersion(record.estimate)
  return canEditEstimate(record) && latest !== null && latest.status !== 'DRAFT'
}

function canNotifyEstimateOverrun(record: WorkOrderEstimateActionRecord): boolean {
  const overrun = record.estimate?.overrun_warning ?? null
  return (
    hasOverrunBanner(overrun) &&
    pendingVersionCoveringOverrun(record.estimate) === null &&
    !record.isLocked &&
    record.orderStatus !== 'INVOICED' &&
    overrun?.requires_customer_notice === true
  )
}

function pageOrLink(
  id: string,
  handler: (page: WorkOrderEstimatePageHandlers) => (() => void) | undefined,
) {
  return (record: WorkOrderEstimateActionRecord, context: WorkOrderEstimateActionContext) => {
    const run = context.page ? handler(context.page) : undefined
    if (run) {
      run()
      return
    }
    context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), id))
  }
}

export function createWorkOrderEstimateActions(
  t: TFunction<'workshop'>,
): WorkOrderEstimateActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderResumeWaitingTasks,
      kind: 'run',
      label: t('resumeWaitingTasks.button'),
      icon: PlayCircle,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) =>
        record.waitingCustomerTaskCount > 0 && isWorkshopEstimateOrderOpen(record.orderStatus),
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderResumeWaitingTasks,
        (page) => page.resumeWaitingTasks,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderCreateEstimate,
      kind: 'run',
      label: t('estimateCard.create'),
      icon: Plus,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) => canEditEstimate(record) && record.estimate === null,
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderCreateEstimate,
        (page) => page.createEstimate,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderReviseEstimate,
      kind: 'run',
      label: t('estimateCard.newVersion'),
      icon: Plus,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: canReviseEstimate,
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderReviseEstimate,
        (page) => page.reviseEstimate,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun,
      kind: 'dialog',
      label: t('estimateCard.notifyCustomer'),
      icon: AlertTriangle,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: canNotifyEstimateOverrun,
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderNotifyEstimateOverrun,
        (page) => page.notifyEstimateOverrun,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate,
      kind: 'dialog',
      label: t('estimateCard.reviseAndSend'),
      icon: Send,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) =>
        needsRevisedSend(record.estimate) &&
        canReviseEstimate(record) &&
        isEstimateSendEnabled(record.estimate),
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderReviseAndSendEstimate,
        (page) => page.reviseAndSendEstimate,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderSendEstimate,
      kind: 'dialog',
      label: t('estimateCard.sendToCustomer'),
      icon: Send,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) =>
        canEditEstimate(record) &&
        latestEstimateVersion(record.estimate)?.status === 'DRAFT' &&
        record.draftHasNoLines !== true &&
        isEstimateSendEnabled(record.estimate),
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderSendEstimate,
        (page) => page.sendEstimate,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderRecordEstimateDecision,
      kind: 'dialog',
      label: t('estimateCard.recordDecision'),
      icon: ClipboardCheck,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) =>
        canEditEstimate(record) &&
        latestEstimateVersion(record.estimate)?.status === 'SENT',
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderRecordEstimateDecision,
        (page) => page.recordEstimateDecision,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderChangeEstimateDecision,
      kind: 'dialog',
      label: t('estimateCard.changeDecision'),
      icon: Undo2,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) =>
        canEditEstimate(record) && Boolean(latestEstimateVersion(record.estimate)?.approval),
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderChangeEstimateDecision,
        (page) => page.changeEstimateDecision,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderPreviewEstimate,
      kind: 'dialog',
      label: t('estimateCard.previewAction'),
      icon: Eye,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) => latestEstimateVersion(record.estimate)?.status === 'DRAFT',
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderPreviewEstimate,
        (page) => page.previewEstimate,
      ),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderPlanAppointment,
      kind: 'navigate',
      label: t('estimateCard.nextSteps.planAppointment'),
      icon: CalendarPlus,
      isAllowed: canManageWorkshopEstimates,
      isEnabled: (record) =>
        canEditEstimate(record) &&
        record.orderStatus === 'INTAKE' &&
        Boolean(record.vehicleId) &&
        latestEstimateVersion(record.estimate)?.status === 'APPROVED',
      run: (record, context) => {
        if (record.vehicleId) {
          context.navigate(buildPlannerCreateHref({ vehicleId: record.vehicleId, orderId: record.orderId }))
        }
      },
    },
    {
      id: ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf,
      kind: 'run',
      label: t('estimateCard.pdfDownload'),
      icon: Download,
      isAllowed: canOpenEstimate,
      isEnabled: (record) => latestDownloadableEstimateVersion(record.estimate) !== null,
      run: pageOrLink(
        ENTITY_ACTION_IDS.workOrderDownloadEstimatePdf,
        (page) => page.downloadEstimatePdf,
      ),
    },
  ]
}
