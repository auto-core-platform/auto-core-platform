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
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { OrderPartiesSummary } from './OrderParties'

/** The tasks the customer still has to answer. Their work does not go on until the advisor resumes them (AUT-355). */
function countWaitingTasks(tasks: ReadonlyArray<{ status: string }> | null | undefined): number {
  return (tasks ?? []).filter((task) => task.status === 'WAITING_CUSTOMER').length
}

/** Estimate, waiting-task and customer communication panels. Only members who manage estimates see them. */
export function OrderAdvisorPanels({ order, isLocked }: { order: WorkshopOrder; isLocked: boolean }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return null

  return (
    <>
      <MechanicFindingAdvisorPanel orderId={order.id} />
      <OrderPartiesSummary
        order={order}
        customerName={order.customer ? (getCustomerDisplayName(order.customer) ?? '') : ''}
      />
      <VehicleHolderHint customerId={order.customer?.id} vehicleId={order.vehicle_id} />
      <WorkshopEstimateCard
        orderId={order.id}
        orderStatus={order.status}
        isLocked={isLocked}
        orderRevision={JSON.stringify(order.tasks ?? [])}
        customer={order.customer ?? null}
        vehicleId={order.vehicle_id}
      />
      <ResumeWaitingTasksPanel
        orderId={order.id}
        waitingCount={countWaitingTasks(order.tasks)}
        orderStatus={order.status}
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
