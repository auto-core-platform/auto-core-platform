import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import {
  canAcceptWorkshopOrder,
  canCheckInWorkshopOrder,
  canManageWorkshopTasks,
  canOpenBackOfficeDetail,
  canUpdateWorkshopOrder,
} from '@/features/actions/action-role-predicates'
import { useOrderMechanicFindings } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { isWorkOrderInvoiceOpenable } from '@/features/actions/work-order-detail-actions'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { supplyHeadline } from '@/features/part-supply/supply-headline'
import { deriveNextStep, type NextStep } from '@/features/workshop/next-step'
import { nextStepText } from '@/features/workshop/next-step-text'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { workshopOrderMainAction, workshopOrderReason, type WorkshopMainActionKind } from '../workshop-order-main-action'

export interface WorkshopOrderStep {
  /** Something the main action depends on is still loading: nothing is offered or said yet, so nothing changes later. */
  loading: boolean
  main: WorkshopMainActionKind | null
  step: NextStep | null
  /** What the order waits for, beside the main action. */
  text: string | null
}

/** The next step of the order, what this member can do about it, and the reason in a few words (AUT-4032). */
export function useWorkshopOrderStep(order: WorkshopOrder, checkInHref: string | null): WorkshopOrderStep {
  const { t, i18n } = useTranslation('workshop')
  const access = useAccess()
  const mayEstimate = canManageWorkshopEstimates(access)
  const asksCheckIn = Boolean(checkInHref) && order.status === 'INTAKE'
  const estimate = useWorkshopOrderEstimate(mayEstimate ? order.id : '')
  const checkIn = useWorkshopCheckIn(order.id, asksCheckIn)
  const supply = usePartSupplyState()
  const missingPartLineIds = supply?.missingLineIds ?? null
  // Without the right to read findings nothing is asked; a failed read shows no finding step.
  const findings = useOrderMechanicFindings(can(access, 'workshop.finding.read') ? order.id : null)
  const loading = !access.ready || findings.isLoading || (mayEstimate && estimate.isPending) || (asksCheckIn && checkIn.isPending)
  const step = deriveNextStep({
    order,
    estimate: estimate.data,
    checkInOpen: asksCheckIn && checkIn.isSuccess && checkIn.data?.status !== 'COMPLETED',
    openFindings: (findings.data ?? []).filter((finding) => finding.status === 'PENDING').length,
    missingPartLineIds,
  })
  const main = workshopOrderMainAction({
    status: order.status,
    step,
    invoiceOpenable: isWorkOrderInvoiceOpenable(order),
    openTaskCount: (order.tasks ?? []).filter((task) => task.status !== 'DONE').length,
    rights: {
      accept: canAcceptWorkshopOrder(access),
      checkIn: canCheckInWorkshopOrder(access),
      updateOrder: canUpdateWorkshopOrder(access),
      tasks: canManageWorkshopTasks(access),
      estimate: mayEstimate,
      billing: canOpenBackOfficeDetail(access),
    },
  })
  if (loading) return { loading, main: null, step, text: null }
  const reason = workshopOrderReason({ status: order.status, step, main })
  const supplied = supply && missingPartLineIds ? supplyHeadline(missingPartLineIds, supply.lines) : null
  const text = reason === 'step' && step ? nextStepText(t, step, { supply: supplied, language: i18n.language }) : null
  return { loading, main, step, text: reason && reason !== 'step' ? t(`orderPage.reason.${reason}`) : text }
}
