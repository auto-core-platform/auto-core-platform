import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { MechanicFindingAdvisorPanel } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { ResumeWaitingTasksPanel } from '@/components/workshop/ResumeWaitingTasksPanel'
import { WorkshopCommunicationTimeline } from '@/components/workshop/WorkshopCommunicationTimeline'
import { VehicleHolderHint } from '@/components/workshop/VehicleHolderHint'
import { WorkshopEstimateCard } from '@/components/workshop/WorkshopEstimateCard'
import { WorkshopRescheduleNoticeHost } from '@/components/workshop/WorkshopRescheduleNoticeHost'
import { WorkshopReadyEmailNotice } from '@/components/workshop/WorkshopReadyEmailNotice'
import { getCustomerDisplayName } from '@/pages/customers/customer-detail-model'
import { ApprovalLimitContext } from '@/features/workshop/approval-limit'
import { useExtraWorkWarning } from '@/features/workshop/use-extra-work-warning'
import { estimateCardCustomerOf } from '@/features/workshop/payer-references'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { OrderBlockNotice } from './OrderBlockNotice'
import { OrderPartiesSummary } from './OrderParties'

/** The tasks the customer still has to answer. Their work does not go on until the advisor resumes them (AUT-355). */
function countWaitingTasks(tasks: ReadonlyArray<{ status: string }> | null | undefined): number {
  return (tasks ?? []).filter((task) => task.status === 'WAITING_CUSTOMER').length
}

/** The estimate card (Kostenrahmen at its top) for the main column, with the not-the-holder hint (AUT-2531) above it. Only members who manage estimates see it. */
export function OrderEstimatePanel({ order, isLocked }: { order: WorkshopOrder; isLocked: boolean }) {
  const access = useAccess()
  useExtraWorkWarning(order)
  if (!canManageWorkshopEstimates(access)) return null
  return (
    <>
      <OrderBlockNotice order={order} />
      <VehicleHolderHint customerId={order.customer?.id} vehicleId={order.vehicle_id} />
      <ApprovalLimitContext value={order.approvalLimitCheck ?? null}>
        <WorkshopEstimateCard
          orderId={order.id}
          orderStatus={order.status}
          isLocked={isLocked}
          orderRevision={JSON.stringify(order.tasks ?? [])}
          customer={estimateCardCustomerOf(order)}
          vehicleId={order.vehicle_id}
        />
      </ApprovalLimitContext>
    </>
  )
}

/** Tasks waiting for the customer's answer, below the repair tasks in the main column. */
export function OrderWaitingTasksPanel({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null
  return (
    <ResumeWaitingTasksPanel
      orderId={order.id}
      waitingCount={countWaitingTasks(order.tasks)}
      orderStatus={order.status}
    />
  )
}

/** Mechanic finding, parties, ready email, reschedule and customer communication panels for the context column. */
export function OrderAdvisorSidePanels({ order }: { order: WorkshopOrder }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null

  return (
    <>
      <MechanicFindingAdvisorPanel orderId={order.id} tasks={order.tasks} />
      <OrderPartiesSummary
        order={order}
        customerName={order.customer ? (getCustomerDisplayName(order.customer) ?? '') : ''}
      />
      <WorkshopReadyEmailNotice
        orderId={order.id}
        notice={order.ready_email_notice}
        customer={order.customer ?? null}
      />
      <WorkshopRescheduleNoticeHost order={order} />
      <WorkshopCommunicationTimeline orderId={order.id} />
    </>
  )
}
